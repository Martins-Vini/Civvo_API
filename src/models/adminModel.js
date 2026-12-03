import { pool } from '../config/conexao.js';

export class AdminError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'AdminError';
        this.status = status;
    }
}

const STATUS_DENUNCIA = ['PENDENTE', 'ANALISADO', 'IGNORADO'];
const MAX_HORAS = 24 * 365 * 5; // 5 anos

async function transacao(fn) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const r = await fn(conn);
        await conn.commit();
        return r;
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}

async function auditar(conn, { tabela, acao, registroId, antigo = null, novo = null, descricao, adminUserId, ongId = null }) {
    await conn.query(
        `INSERT INTO AUDIT_LOGS (table_name, action_type, record_id, old_data, new_data, description, actor_user_id, target_ong_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [tabela, acao, registroId, antigo ? JSON.stringify(antigo) : null, novo ? JSON.stringify(novo) : null, descricao, adminUserId, ongId]
    );
}

/* null / vazio / "PERMANENTE" = para sempre; senão, número de horas (1 hora até 5 anos) */
function normalizarDuracao(horas) {
    if (horas === null || horas === undefined || horas === '' || horas === 'PERMANENTE') return null;
    const h = Number(horas);
    if (!Number.isFinite(h) || h < 1 || h > MAX_HORAS) {
        throw new AdminError('Duração inválida. Use de 1 hora a 5 anos, ou escolha permanente.');
    }
    return Math.floor(h);
}

const sqlAte = (horas) => (horas === null ? { expr: 'NULL', params: [] } : { expr: 'DATE_ADD(NOW(), INTERVAL ? HOUR)', params: [horas] });

/* contas de admin nunca são moderadas por este caminho */
async function usuarioAlvo(conn, userId) {
    const [rows] = await conn.query(
        `SELECT u.id, u.email, u.user_type, o.id AS ong_id
         FROM USERS u LEFT JOIN ONGS_PROFILES o ON o.user_id = u.id
         WHERE u.id = ?`,
        [userId]
    );
    if (!rows.length) throw new AdminError('Usuário não encontrado.', 404);
    if (rows[0].user_type === 'ADMIN') throw new AdminError('Contas de administrador não podem ser moderadas por aqui.', 403);
    return rows[0];
}

const escaparLike = (s) => String(s).replace(/[\\%_]/g, (c) => '\\' + c);

class AdminModel {
    /* ---------------- login / perfil do admin ---------------- */
    static async buscarPorEmail(email) {
        const [rows] = await pool.query(
            `SELECT u.id, u.email, u.password_hash, u.user_type, u.is_active AS user_active,
                    a.id AS admin_profile_id, a.nome_completo, a.role_level, a.is_active AS admin_active,
                    o.id AS ong_profile_id
             FROM USERS u
             JOIN ADMIN_PROFILES a ON a.user_id = u.id
             LEFT JOIN ONGS_PROFILES o ON o.user_id = u.id AND o.is_admin = TRUE
             WHERE u.email = ? AND u.user_type = 'ADMIN'`,
            [email]
        );
        return rows[0] || null;
    }

    static async perfilPorUserId(userId) {
        const [rows] = await pool.query(
            `SELECT u.id, u.email, a.nome_completo, a.cargo, a.role_level, o.id AS ong_profile_id
             FROM USERS u
             JOIN ADMIN_PROFILES a ON a.user_id = u.id
             LEFT JOIN ONGS_PROFILES o ON o.user_id = u.id AND o.is_admin = TRUE
             WHERE u.id = ?`,
            [userId]
        );
        return rows[0] || null;
    }

    /* ---------------- denúncias ---------------- */
    static async listarDenuncias() {
        const [rows] = await pool.query(`
            SELECT r.id, r.post_id, r.user_id, r.reason, r.status, r.created_at,
                   u.email AS autor_denuncia_email,
                   p.ong_id, p.caption AS post_caption, p.type AS post_type,
                   o.nome_fantasia AS ong_nome, o.user_id AS ong_user_id
            FROM POST_REPORTS r
            JOIN USERS u ON r.user_id = u.id
            JOIN POSTS p ON r.post_id = p.id
            LEFT JOIN ONGS_PROFILES o ON o.id = p.ong_id
            ORDER BY r.created_at DESC
            LIMIT 500
        `);
        return rows;
    }

    static async listarDenunciasComentarios() {
        const [rows] = await pool.query(`
            SELECT r.id, r.comment_id, r.user_id, r.reason, r.status, r.created_at,
                   u.email AS autor_denuncia_email,
                   c.content AS comment_content, c.post_id AS comment_post_id, c.user_id AS comment_user_id,
                   c.is_hidden AS comment_hidden,
                   COALESCE(o.nome_fantasia, CONCAT(d.nome, ' ', d.sobrenome), cu.email) AS autor_comentario_nome
            FROM COMMENT_REPORTS r
            JOIN USERS u ON u.id = r.user_id
            JOIN POST_COMMENT c ON c.id = r.comment_id
            JOIN USERS cu ON cu.id = c.user_id
            LEFT JOIN ONGS_PROFILES o ON o.user_id = cu.id
            LEFT JOIN DOADORES_PROFILES d ON d.user_id = cu.id
            ORDER BY r.created_at DESC
            LIMIT 500
        `);
        return rows;
    }

    /* tabela vem só do controller (POST_REPORTS ou COMMENT_REPORTS), nunca do cliente */
    static async atualizarStatusDenuncia(tabela, reportId, novoStatus) {
        if (!['POST_REPORTS', 'COMMENT_REPORTS'].includes(tabela)) throw new AdminError('Tabela inválida.');
        if (!STATUS_DENUNCIA.includes(novoStatus)) throw new AdminError(`Status inválido. Use ${STATUS_DENUNCIA.join(', ')}.`);
        const [result] = await pool.query(`UPDATE ${tabela} SET status = ? WHERE id = ?`, [novoStatus, reportId]);
        return result.affectedRows > 0;
    }

    /* ---------------- perfis ---------------- */
    static async listarUsuarios({ q = '', tipo = '', status = '' } = {}) {
        const where = [`u.user_type <> 'ADMIN'`];
        const params = [];

        const termo = String(q || '').trim().slice(0, 80);
        if (termo) {
            const like = `%${escaparLike(termo)}%`;
            where.push(`(u.email LIKE ? OR o.nome_fantasia LIKE ? OR d.nome LIKE ? OR d.sobrenome LIKE ? OR d.apelido_unico LIKE ?)`);
            params.push(like, like, like, like, like);
        }
        if (tipo === 'DOADOR' || tipo === 'ONG') {
            where.push('u.user_type = ?');
            params.push(tipo);
        }
        if (status === 'MODERADOS') {
            where.push(`(u.mod_status <> 'NENHUM' AND (u.mod_until IS NULL OR u.mod_until > NOW()))`);
        }

        const [rows] = await pool.query(
            `SELECT u.id, u.email, u.user_type, u.created_at, u.mod_status, u.mod_until, u.mod_reason,
                    (u.mod_status <> 'NENHUM' AND (u.mod_until IS NULL OR u.mod_until > NOW())) AS moderacao_ativa,
                    COALESCE(o.nome_fantasia, CONCAT(d.nome, ' ', d.sobrenome)) AS nome,
                    o.id AS ong_id, d.apelido_unico AS apelido
             FROM USERS u
             LEFT JOIN ONGS_PROFILES o ON o.user_id = u.id
             LEFT JOIN DOADORES_PROFILES d ON d.user_id = u.id
             WHERE ${where.join(' AND ')}
             ORDER BY u.created_at DESC
             LIMIT 40`,
            params
        );
        return rows;
    }

    /* acao: OCULTAR (some da busca/feed) | SUSPENDER (não consegue entrar) | RESTAURAR */
    static async moderarUsuario(adminUserId, userId, { acao, duracao_horas, motivo } = {}) {
        const mapa = { OCULTAR: 'OCULTO', SUSPENDER: 'SUSPENSO', RESTAURAR: 'NENHUM' };
        const novoStatus = mapa[acao];
        if (!novoStatus) throw new AdminError('Ação inválida. Use OCULTAR, SUSPENDER ou RESTAURAR.');

        const horas = novoStatus === 'NENHUM' ? null : normalizarDuracao(duracao_horas);
        const razao = novoStatus === 'NENHUM' ? null : String(motivo || '').trim().slice(0, 255) || null;

        return transacao(async (conn) => {
            const alvo = await usuarioAlvo(conn, userId);
            const ate = sqlAte(horas);

            await conn.query(
                `UPDATE USERS SET mod_status = ?, mod_until = ${ate.expr}, mod_reason = ? WHERE id = ?`,
                [novoStatus, ...ate.params, razao, userId]
            );

            const [[depois]] = await conn.query('SELECT mod_status, mod_until, mod_reason FROM USERS WHERE id = ?', [userId]);

            await auditar(conn, {
                tabela: 'USERS',
                acao: 'UPDATE',
                registroId: userId,
                novo: depois,
                descricao: `Moderação: ${acao} ${alvo.email}`.slice(0, 255),
                adminUserId,
                ongId: alvo.ong_id,
            });

            return depois;
        });
    }

    /* apaga a conta e tudo que cascateia (publicações, comentários, doações como doador...) */
    static async excluirUsuario(adminUserId, userId) {
        return transacao(async (conn) => {
            const alvo = await usuarioAlvo(conn, userId);

            await auditar(conn, {
                tabela: 'USERS',
                acao: 'DELETE',
                registroId: userId,
                antigo: { email: alvo.email, user_type: alvo.user_type },
                descricao: `Conta excluída pelo admin: ${alvo.email}`.slice(0, 255),
                adminUserId,
            });

            await conn.query('DELETE FROM USERS WHERE id = ?', [userId]);
            return true;
        });
    }

    /* ---------------- publicações ---------------- */
    /* exclusão lógica (soft delete): is_active = FALSE; a publicação sai do app mas continua no banco */
    static async excluirPost(adminUserId, postId) {
        return transacao(async (conn) => {
            const [rows] = await conn.query('SELECT id, ong_id, type, caption FROM POSTS WHERE id = ? AND is_active = TRUE', [postId]);
            if (!rows.length) throw new AdminError('Publicação não encontrada.', 404);
            const p = rows[0];

            await auditar(conn, {
                tabela: 'POSTS',
                acao: 'DELETE',
                registroId: postId,
                antigo: { ong_id: p.ong_id, type: p.type, caption: String(p.caption || '').slice(0, 500) },
                descricao: `Publicação #${postId} excluída pelo admin (exclusão lógica)`,
                adminUserId,
                ongId: p.ong_id,
            });

            await conn.query('UPDATE POSTS SET is_active = FALSE WHERE id = ?', [postId]);
            return true;
        });
    }

    /* ---------------- comentários ---------------- */
    /* exclusão lógica: desativa o comentário e todas as respostas dele (mesma regra do PostModel.deleteComment) */
    static async excluirComentario(adminUserId, commentId) {
        return transacao(async (conn) => {
            const [rows] = await conn.query(
                'SELECT id, post_id, user_id, content FROM POST_COMMENT WHERE id = ? AND is_active = TRUE',
                [commentId]
            );
            if (!rows.length) throw new AdminError('Comentário não encontrado.', 404);
            const c = rows[0];

            const ids = [Number(commentId)];
            let fronteira = [Number(commentId)];
            while (fronteira.length) {
                const [filhos] = await conn.query(
                    'SELECT id FROM POST_COMMENT WHERE post_id = ? AND parent_comment_id IN (?) AND is_active = TRUE',
                    [c.post_id, fronteira]
                );
                fronteira = filhos.map((r) => r.id).filter((id) => !ids.includes(id));
                ids.push(...fronteira);
            }

            await auditar(conn, {
                tabela: 'POST_COMMENT',
                acao: 'DELETE',
                registroId: commentId,
                antigo: { post_id: c.post_id, user_id: c.user_id, content: String(c.content || '').slice(0, 500), respostas_removidas: ids.length - 1 },
                descricao: `Comentário #${commentId} excluído pelo admin (exclusão lógica)`,
                adminUserId,
            });

            await conn.query('UPDATE POST_COMMENT SET is_active = FALSE WHERE id IN (?)', [ids]);
            return ids.length;
        });
    }

    static async ocultarComentario(adminUserId, commentId, duracaoHoras) {
        const horas = normalizarDuracao(duracaoHoras);
        return transacao(async (conn) => {
            const ate = sqlAte(horas);
            const [r] = await conn.query(
                `UPDATE POST_COMMENT SET is_hidden = TRUE, hidden_until = ${ate.expr} WHERE id = ?`,
                [...ate.params, commentId]
            );
            if (!r.affectedRows) throw new AdminError('Comentário não encontrado.', 404);

            const [[depois]] = await conn.query('SELECT is_hidden, hidden_until FROM POST_COMMENT WHERE id = ?', [commentId]);
            await auditar(conn, {
                tabela: 'POST_COMMENT',
                acao: 'UPDATE',
                registroId: commentId,
                novo: depois,
                descricao: `Comentário #${commentId} ocultado pelo admin`,
                adminUserId,
            });
            return depois;
        });
    }

    static async mostrarComentario(adminUserId, commentId) {
        return transacao(async (conn) => {
            const [r] = await conn.query('UPDATE POST_COMMENT SET is_hidden = FALSE, hidden_until = NULL WHERE id = ?', [commentId]);
            if (!r.affectedRows) throw new AdminError('Comentário não encontrado.', 404);
            await auditar(conn, {
                tabela: 'POST_COMMENT',
                acao: 'UPDATE',
                registroId: commentId,
                novo: { is_hidden: 0 },
                descricao: `Comentário #${commentId} reexibido pelo admin`,
                adminUserId,
            });
            return true;
        });
    }

    /* ---------------- diálogo do admin (texto + links + imagens/vídeos já enviados) ---------------- */
    static async criarDialogo(adminUserId, ongId, { caption, media } = {}) {
        const texto = String(caption ?? '').trim();
        const arquivos = Array.isArray(media) ? media : [];

        if (!texto && !arquivos.length) throw new AdminError('Escreva um texto ou anexe uma imagem ou vídeo.');
        if (texto.length > 2000) throw new AdminError('O texto pode ter no máximo 2000 caracteres.');
        if (arquivos.length > 4) throw new AdminError('Anexe no máximo 4 arquivos.');

        for (const m of arquivos) {
            if (!m || typeof m.url !== 'string' || !/^https:\/\//i.test(m.url) || m.url.length > 255) {
                throw new AdminError('Um dos anexos tem um endereço inválido.');
            }
            if (!['IMAGE', 'VIDEO'].includes(m.type)) throw new AdminError('Tipo de anexo inválido. Use IMAGE ou VIDEO.');
        }

        return transacao(async (conn) => {
            const [r] = await conn.query(`INSERT INTO POSTS (ong_id, type, caption) VALUES (?, 'DIALOGO', ?)`, [ongId, texto || null]);
            const postId = r.insertId;

            for (const m of arquivos) {
                await conn.query('INSERT INTO POST_MEDIA (post_id, file_url, media_type) VALUES (?, ?, ?)', [postId, m.url, m.type]);
            }

            await auditar(conn, {
                tabela: 'POSTS',
                acao: 'INSERT',
                registroId: postId,
                novo: { type: 'DIALOGO', midias: arquivos.length },
                descricao: `Diálogo #${postId} publicado pelo admin`,
                adminUserId,
                ongId,
            });
            return postId;
        });
    }

    /* edita o texto de um diálogo: o admin dono dele (ou um SUPER ADMIN) */
    static async editarDialogo(adminUserId, adminOngId, roleLevel, postId, caption) {
        const texto = String(caption ?? '').trim();
        if (texto.length > 2000) throw new AdminError('O texto pode ter no máximo 2000 caracteres.');

        return transacao(async (conn) => {
            const [rows] = await conn.query(
                `SELECT id, ong_id, caption FROM POSTS WHERE id = ? AND type = 'DIALOGO' AND is_active = TRUE`,
                [postId]
            );
            if (!rows.length) throw new AdminError('Diálogo não encontrado.', 404);
            if (rows[0].ong_id !== adminOngId && roleLevel !== 'SUPER ADMIN') {
                throw new AdminError('Você só pode editar os seus próprios diálogos.', 403);
            }

            if (!texto) {
                const [[{ n }]] = await conn.query(
                    'SELECT COUNT(*) AS n FROM POST_MEDIA WHERE post_id = ? AND is_active = TRUE',
                    [postId]
                );
                if (!n) throw new AdminError('O diálogo precisa ter texto ou ao menos um anexo.');
            }

            await conn.query('UPDATE POSTS SET caption = ?, is_edited = TRUE WHERE id = ?', [texto || null, postId]);

            await auditar(conn, {
                tabela: 'POSTS',
                acao: 'UPDATE',
                registroId: postId,
                antigo: { caption: rows[0].caption },
                novo: { caption: texto || null },
                descricao: `Diálogo #${postId} editado pelo admin`,
                adminUserId,
                ongId: rows[0].ong_id,
            });
            return true;
        });
    }
}

export default AdminModel;