import { pool } from '../config/conexao.js';
import { encryptText, decryptText } from '../utils/cryptoUtils.js';
import { ErroChat } from './erroChat.js';

export { ErroChat };

/* Reações permitidas. O front usa a mesma lista (CHAT_REACOES em views/chat.js). */
export const REACOES = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export const EDITAR_ATE_MIN = 15; /* só dá para editar nos primeiros 15 minutos */
export const APAGAR_TODOS_ATE_MIN = 48 * 60; /* "apagar para todos" nas primeiras 48 horas */
export const MAX_FIXADAS = 3;

/* consulta base das mensagens: já traz os dados do momento (miniatura, ONG e se expirou),
   um resumo da mensagem respondida e se esta mensagem está fixada */
const SELECT_MSG = `
    SELECT m.*,
           mo.caption AS moment_caption,
           (mo.id IS NULL OR mo.is_active = FALSE OR mo.expires_at <= NOW()) AS moment_expired,
           op.nome_fantasia AS moment_ong_nome,
           op.logo_url AS moment_ong_logo,
           r.id AS reply_id,
           r.sender_id AS reply_sender_id,
           r.content_encrypted AS reply_content_enc,
           r.media_type AS reply_media_type,
           r.media_name AS reply_media_name,
           r.deleted_at AS reply_deleted_at,
           (pn.id IS NOT NULL) AS is_pinned
    FROM CHAT_MESSAGES m
    LEFT JOIN MOMENTS mo ON mo.id = m.moment_id
    LEFT JOIN ONGS_PROFILES op ON op.id = mo.ong_id
    LEFT JOIN CHAT_MESSAGES r ON r.id = m.reply_to_id
    LEFT JOIN CHAT_PINNED_MESSAGES pn ON pn.message_id = m.id`;

/* mensagem escondida só para este usuário ("apagar para mim") */
const NAO_ESCONDIDA = `NOT EXISTS (SELECT 1 FROM CHAT_MESSAGE_HIDDEN h WHERE h.message_id = m.id AND h.user_id = ?)`;

const resumoDaResposta = (m) => {
    if (!m.reply_id) return null;
    const apagada = !!m.reply_deleted_at;
    return {
        id: m.reply_id,
        sender_id: m.reply_sender_id,
        content: apagada ? '' : (decryptText(m.reply_content_enc) ?? '').slice(0, 140),
        media_type: apagada ? 'text' : m.reply_media_type,
        media_name: apagada ? null : m.reply_media_name,
        deleted: apagada,
    };
};

/* reactions: [{ user_id, emoji }] (já vem do banco; ver anexarReacoes) */
const paraMensagem = (m, reacoes = []) => {
    const apagada = !!m.deleted_at;
    const momento = !apagada && (m.media_type === 'moment_reply' || m.media_type === 'moment_share');

    return {
        id: m.id,
        conversation_id: m.conversation_id,
        sender_id: m.sender_id,
        content: apagada ? '' : (decryptText(m.content_encrypted) ?? ''),
        media_url: apagada ? null : m.media_url,
        media_type: m.media_type,
        media_name: apagada ? null : m.media_name,
        media_size: apagada ? null : m.media_size,
        audio_duration_seconds: apagada ? null : m.audio_duration_seconds,
        shared_post_id: apagada ? null : (m.shared_post_id ?? null),
        shared_profile_type: apagada ? null : (m.shared_profile_type ?? null),
        shared_profile_id: apagada ? null : (m.shared_profile_id ?? null),
        moment_id: apagada ? null : (m.moment_id ?? null),
        moment: momento
            ? {
                  id: m.moment_id ?? null,
                  mediaUrl: m.media_url, // cópia gravada na mensagem: continua existindo se o momento sumir
                  caption: m.moment_caption ?? null,
                  ongNome: m.moment_ong_nome ?? null,
                  ongLogo: m.moment_ong_logo ?? null,
                  expired: !!Number(m.moment_expired ?? 1),
              }
            : null,
        reply_to_id: m.reply_to_id ?? null,
        reply_to: resumoDaResposta(m),
        forwarded: !!m.forwarded,
        edited: !!m.edited_at && !apagada,
        deleted: apagada,
        pinned: !!Number(m.is_pinned ?? 0) && !apagada,
        reactions: reacoes,
        is_read: !!m.is_read,
        delivered: !!m.delivered_at || !!m.is_read,
        created_at: m.created_at,
    };
};

/* busca as reações de várias mensagens de uma vez e coloca em cada uma */
async function anexarReacoes(linhas) {
    if (!linhas.length) return [];
    const ids = linhas.map((l) => l.id);
    const [rs] = await pool.query('SELECT message_id, user_id, emoji FROM CHAT_REACTIONS WHERE message_id IN (?) ORDER BY id', [ids]);

    const porMsg = new Map();
    for (const r of rs) {
        if (!porMsg.has(r.message_id)) porMsg.set(r.message_id, []);
        porMsg.get(r.message_id).push({ user_id: r.user_id, emoji: r.emoji });
    }
    return linhas.map((l) => paraMensagem(l, porMsg.get(l.id) || []));
}

/* carrega a mensagem + os participantes da conversa e garante que `userId` participa */
async function carregarComoParticipante(messageId, userId) {
    const [r] = await pool.query(
        `SELECT m.id, m.conversation_id, m.sender_id, m.media_type, m.deleted_at, m.created_at,
                TIMESTAMPDIFF(MINUTE, m.created_at, NOW()) AS idade_min,
                c.user_one_id, c.user_two_id
           FROM CHAT_MESSAGES m
           JOIN CHAT_CONVERSATIONS c ON c.id = m.conversation_id
          WHERE m.id = ?`,
        [Number(messageId)]
    );
    const m = r[0];
    const eu = Number(userId);
    if (!m || (m.user_one_id !== eu && m.user_two_id !== eu)) throw new ErroChat(404, 'Mensagem não encontrada.');
    m.participantes = [m.user_one_id, m.user_two_id];
    return m;
}

export const ChatModel = {
    /* cria a conversa (status PENDENTE, até o outro lado aceitar) ou devolve a que já existe.
       retorna { id, status, requestedBy, isNew } */
    async getOrCreateConversation(a, b) {
        const [u1, u2] = Number(a) < Number(b) ? [Number(a), Number(b)] : [Number(b), Number(a)];
        const [existing] = await pool.query(
            'SELECT id, status, requested_by FROM CHAT_CONVERSATIONS WHERE user_one_id = ? AND user_two_id = ?', [u1, u2]);
        if (existing.length) {
            return { id: existing[0].id, status: existing[0].status, requestedBy: existing[0].requested_by, isNew: false };
        }
        const [r] = await pool.query(
            'INSERT INTO CHAT_CONVERSATIONS (user_one_id, user_two_id, status, requested_by) VALUES (?, ?, ?, ?)',
            [u1, u2, 'PENDENTE', Number(a)]);
        return { id: r.insertId, status: 'PENDENTE', requestedBy: Number(a), isNew: true };
    },

    /* aceita o pedido de conversa: só quem RECEBEU o pedido (não é o requested_by) pode aceitar */
    async aceitarConversa(conversationId, userId) {
        const [r] = await pool.query(
            `SELECT id, user_one_id, user_two_id, status, requested_by FROM CHAT_CONVERSATIONS WHERE id = ?`,
            [Number(conversationId)]);
        const conv = r[0];
        if (!conv) throw new Error('Conversa não encontrada.');
        const souParticipante = conv.user_one_id === Number(userId) || conv.user_two_id === Number(userId);
        if (!souParticipante) throw new Error('Você não participa desta conversa.');
        if (conv.status === 'ACEITA') return conv;
        if (conv.requested_by === Number(userId)) throw new Error('Aguarde a outra pessoa aceitar a conversa.');
        await pool.query(`UPDATE CHAT_CONVERSATIONS SET status = 'ACEITA' WHERE id = ?`, [conv.id]);
        return { ...conv, status: 'ACEITA' };
    },

    /* devolve a conversa se o usuário participa dela, senão null */
    async participa(conversationId, userId) {
        const [r] = await pool.query(
            `SELECT id, user_one_id, user_two_id FROM CHAT_CONVERSATIONS
             WHERE id = ? AND (user_one_id = ? OR user_two_id = ?)`,
            [Number(conversationId), Number(userId), Number(userId)]);
        return r[0] || null;
    },

    /* a mensagem existe nesta conversa e não foi apagada? (usado para validar "responder") */
    async mensagemDaConversa(messageId, conversationId) {
        const [r] = await pool.query(
            'SELECT id, sender_id FROM CHAT_MESSAGES WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL',
            [Number(messageId), Number(conversationId)]);
        return r[0] || null;
    },

    async saveMessage({
        conversationId, senderId, content, mediaUrl, mediaType, mediaName, mediaSize, audioSeconds,
        sharedPostId, sharedProfileType, sharedProfileId, momentId, replyToId, forwarded, entregue,
    }) {
        const [r] = await pool.query(
            `INSERT INTO CHAT_MESSAGES
               (conversation_id, sender_id, content_encrypted, media_url, media_type, media_name, media_size,
                audio_duration_seconds, shared_post_id, shared_profile_type, shared_profile_id, moment_id,
                reply_to_id, forwarded, delivered_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${entregue ? 'NOW()' : 'NULL'})`,
            [conversationId, senderId, encryptText(content), mediaUrl || null, mediaType || 'text',
             mediaName || null, mediaSize || null, audioSeconds || null,
             sharedPostId || null, sharedProfileType || null, sharedProfileId || null, momentId || null,
             replyToId || null, forwarded ? 1 : 0]);
        await pool.query('UPDATE CHAT_CONVERSATIONS SET updated_at = NOW() WHERE id = ?', [conversationId]);
        return this.obterMensagem(r.insertId);
    },

    async obterMensagem(messageId) {
        const [m] = await pool.query(`${SELECT_MSG} WHERE m.id = ?`, [Number(messageId)]);
        if (!m.length) return null;
        return (await anexarReacoes(m))[0];
    },

    /* `userId` (opcional): esconde o que essa pessoa apagou "para mim" */
    async getMessages(conversationId, userId = null) {
        const [rows] = userId != null
            ? await pool.query(
                `${SELECT_MSG} WHERE m.conversation_id = ? AND ${NAO_ESCONDIDA} ORDER BY m.created_at ASC, m.id ASC`,
                [conversationId, Number(userId)])
            : await pool.query(
                `${SELECT_MSG} WHERE m.conversation_id = ? ORDER BY m.created_at ASC, m.id ASC`, [conversationId]);
        return anexarReacoes(rows);
    },

    async marcarLidas(conversationId, userId) {
        const [r] = await pool.query(
            `UPDATE CHAT_MESSAGES SET is_read = TRUE, delivered_at = COALESCE(delivered_at, NOW())
             WHERE conversation_id = ? AND sender_id <> ? AND is_read = FALSE`,
            [conversationId, userId]);
        return r.affectedRows;
    },

    /* ---------- entregue (✓✓ cinza) ---------- */

    /* ao conectar: tudo o que chegou para mim enquanto eu estava offline passa a "entregue".
       Devolve [{ conversationId, outroId }] para avisar quem enviou. */
    async marcarEntregues(userId) {
        const eu = Number(userId);
        const [pend] = await pool.query(
            `SELECT DISTINCT m.conversation_id, IF(c.user_one_id = ?, c.user_two_id, c.user_one_id) AS outro_id
               FROM CHAT_MESSAGES m
               JOIN CHAT_CONVERSATIONS c ON c.id = m.conversation_id
              WHERE (c.user_one_id = ? OR c.user_two_id = ?) AND m.sender_id <> ? AND m.delivered_at IS NULL`,
            [eu, eu, eu, eu]);
        if (!pend.length) return [];

        await pool.query(
            `UPDATE CHAT_MESSAGES m
               JOIN CHAT_CONVERSATIONS c ON c.id = m.conversation_id
                SET m.delivered_at = NOW()
              WHERE (c.user_one_id = ? OR c.user_two_id = ?) AND m.sender_id <> ? AND m.delivered_at IS NULL`,
            [eu, eu, eu]);
        return pend.map((p) => ({ conversationId: p.conversation_id, outroId: p.outro_id }));
    },

    /* ---------- reagir ---------- */

    /* mesma reação de novo = remove; outra reação = troca. Devolve { conversationId, participantes, reactions } */
    async reagir(messageId, userId, emoji) {
        if (!REACOES.includes(emoji)) throw new ErroChat(400, 'Reação inválida.');
        const m = await carregarComoParticipante(messageId, userId);
        if (m.deleted_at) throw new ErroChat(400, 'Não dá para reagir a uma mensagem apagada.');

        const [ex] = await pool.query('SELECT emoji FROM CHAT_REACTIONS WHERE message_id = ? AND user_id = ?', [m.id, Number(userId)]);
        if (ex.length && ex[0].emoji === emoji) {
            await pool.query('DELETE FROM CHAT_REACTIONS WHERE message_id = ? AND user_id = ?', [m.id, Number(userId)]);
        } else {
            await pool.query(
                'INSERT INTO CHAT_REACTIONS (message_id, user_id, emoji) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE emoji = ?',
                [m.id, Number(userId), emoji, emoji]);
        }

        const [rs] = await pool.query('SELECT user_id, emoji FROM CHAT_REACTIONS WHERE message_id = ? ORDER BY id', [m.id]);
        return { conversationId: m.conversation_id, participantes: m.participantes, messageId: m.id, reactions: rs };
    },

    /* ---------- editar ---------- */

    async editar(messageId, userId, texto) {
        const m = await carregarComoParticipante(messageId, userId);
        if (m.sender_id !== Number(userId)) throw new ErroChat(403, 'Você só pode editar as suas mensagens.');
        if (m.deleted_at) throw new ErroChat(400, 'Esta mensagem foi apagada.');
        if (m.media_type !== 'text') throw new ErroChat(400, 'Só mensagens de texto podem ser editadas.');
        if (m.idade_min > EDITAR_ATE_MIN) throw new ErroChat(400, `Só dá para editar até ${EDITAR_ATE_MIN} minutos depois de enviar.`);

        const t = String(texto ?? '').trim();
        if (!t) throw new ErroChat(400, 'A mensagem não pode ficar vazia.');
        if (t.length > 2000) throw new ErroChat(400, 'A mensagem excede o limite de 2000 caracteres.');

        await pool.query('UPDATE CHAT_MESSAGES SET content_encrypted = ?, edited_at = NOW() WHERE id = ?', [encryptText(t), m.id]);
        return { conversationId: m.conversation_id, participantes: m.participantes, messageId: m.id };
    },

    /* ---------- apagar ---------- */

    /* apaga para os dois lados: o registro fica (a conversa mantém a ordem e as respostas), mas sem conteúdo */
    async apagarParaTodos(messageId, userId) {
        const m = await carregarComoParticipante(messageId, userId);
        if (m.sender_id !== Number(userId)) throw new ErroChat(403, 'Você só pode apagar para todos as suas mensagens.');
        if (m.deleted_at) return { conversationId: m.conversation_id, participantes: m.participantes, messageId: m.id };
        if (m.idade_min > APAGAR_TODOS_ATE_MIN) {
            throw new ErroChat(400, 'Só dá para apagar para todos até 48 horas depois de enviar. Você ainda pode apagar só para você.');
        }

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query(
                `UPDATE CHAT_MESSAGES
                    SET deleted_at = NOW(), content_encrypted = NULL, media_url = NULL, media_name = NULL, media_size = NULL,
                        audio_duration_seconds = NULL, shared_post_id = NULL, shared_profile_type = NULL,
                        shared_profile_id = NULL, moment_id = NULL
                  WHERE id = ?`,
                [m.id]);
            await conn.query('DELETE FROM CHAT_REACTIONS WHERE message_id = ?', [m.id]);
            await conn.query('DELETE FROM CHAT_PINNED_MESSAGES WHERE message_id = ?', [m.id]);
            await conn.commit();
        } catch (e) {
            await conn.rollback();
            throw e;
        } finally {
            conn.release();
        }
        return { conversationId: m.conversation_id, participantes: m.participantes, messageId: m.id };
    },

    /* some só para quem pediu */
    async apagarParaMim(messageId, userId) {
        const m = await carregarComoParticipante(messageId, userId);
        await pool.query('INSERT IGNORE INTO CHAT_MESSAGE_HIDDEN (message_id, user_id) VALUES (?, ?)', [m.id, Number(userId)]);
        return { conversationId: m.conversation_id, messageId: m.id };
    },

    /* ---------- fixar ---------- */

    async fixar(messageId, userId, fixar) {
        const m = await carregarComoParticipante(messageId, userId);
        if (m.deleted_at) throw new ErroChat(400, 'Não dá para fixar uma mensagem apagada.');

        if (fixar) {
            const [n] = await pool.query('SELECT COUNT(*) AS total FROM CHAT_PINNED_MESSAGES WHERE conversation_id = ?', [m.conversation_id]);
            const [ja] = await pool.query('SELECT 1 FROM CHAT_PINNED_MESSAGES WHERE message_id = ?', [m.id]);
            if (!ja.length && n[0].total >= MAX_FIXADAS) {
                throw new ErroChat(400, `Você pode fixar até ${MAX_FIXADAS} mensagens. Desafixe uma para fixar outra.`);
            }
            await pool.query(
                'INSERT IGNORE INTO CHAT_PINNED_MESSAGES (conversation_id, message_id, pinned_by) VALUES (?, ?, ?)',
                [m.conversation_id, m.id, Number(userId)]);
        } else {
            await pool.query('DELETE FROM CHAT_PINNED_MESSAGES WHERE message_id = ?', [m.id]);
        }
        return { conversationId: m.conversation_id, participantes: m.participantes, messageId: m.id, pinned: !!fixar };
    },

    /* ---------- presença (online / visto por último) ---------- */

    async presencaDe(userId) {
        /* UNIX_TIMESTAMP: o DATETIME é gravado com o relógio do MySQL; lido como epoch não sofre com o fuso do Node */
        const [r] = await pool.query(
            'SELECT UNIX_TIMESTAMP(last_seen_at) * 1000 AS last_seen_ms, hide_presence FROM USERS WHERE id = ?', [Number(userId)]);
        return r[0] ? { lastSeenMs: r[0].last_seen_ms == null ? null : Number(r[0].last_seen_ms), oculto: !!r[0].hide_presence } : null;
    },

    async atualizarVisto(userId) {
        await pool.query('UPDATE USERS SET last_seen_at = NOW() WHERE id = ?', [Number(userId)]);
    },

    async definirOcultarPresenca(userId, ocultar) {
        await pool.query('UPDATE USERS SET hide_presence = ? WHERE id = ?', [ocultar ? 1 : 0, Number(userId)]);
    },

    /* ids de quem tem conversa comigo e NÃO oculta a presença (quem oculta não vê nem é visto) */
    async parceirosVisiveis(userId) {
        const eu = Number(userId);
        const [rows] = await pool.query(
            `SELECT DISTINCT u.id
               FROM CHAT_CONVERSATIONS c
               JOIN USERS u ON u.id = IF(c.user_one_id = ?, c.user_two_id, c.user_one_id)
              WHERE (c.user_one_id = ? OR c.user_two_id = ?) AND u.hide_presence = FALSE AND u.is_active = TRUE
              LIMIT 1000`,
            [eu, eu, eu]);
        return rows.map((r) => r.id);
    },

    /* os dois têm (ou tiveram) conversa? */
    async temConversa(a, b) {
        const [u1, u2] = Number(a) < Number(b) ? [Number(a), Number(b)] : [Number(b), Number(a)];
        const [r] = await pool.query('SELECT 1 FROM CHAT_CONVERSATIONS WHERE user_one_id = ? AND user_two_id = ?', [u1, u2]);
        return r.length > 0;
    },

    async listarConversas(userId) {
        const [rows] = await pool.query(
            `SELECT c.id AS conversation_id, c.status, c.requested_by,
                    u.id AS peer_id, u.user_type AS peer_tipo,
                    COALESCE(op.nome_fantasia, CONCAT(dp.nome, ' ', dp.sobrenome), 'Usuário Civvo') AS peer_nome,
                    COALESCE(op.logo_url, dp.avatar_url) AS peer_avatar,
                    (SELECT COUNT(*) FROM CHAT_MESSAGES m
                      WHERE m.conversation_id = c.id AND m.sender_id <> ? AND m.is_read = FALSE
                        AND m.deleted_at IS NULL AND ${NAO_ESCONDIDA}) AS unread,
                    (SELECT m.id FROM CHAT_MESSAGES m
                      WHERE m.conversation_id = c.id AND ${NAO_ESCONDIDA}
                      ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_id
             FROM CHAT_CONVERSATIONS c
             JOIN USERS u ON u.id = IF(c.user_one_id = ?, c.user_two_id, c.user_one_id)
             LEFT JOIN ONGS_PROFILES op ON op.user_id = u.id
             LEFT JOIN DOADORES_PROFILES dp ON dp.user_id = u.id
             WHERE c.user_one_id = ? OR c.user_two_id = ?
             ORDER BY c.updated_at DESC`,
            [userId, userId, userId, userId, userId, userId]);

        const lista = [];
        for (const r of rows) {
            let ultima = null;
            if (r.last_id) ultima = await this.obterMensagem(r.last_id);
            lista.push({
                conversationId: r.conversation_id,
                peer: { id: r.peer_id, nome: r.peer_nome, tipo: r.peer_tipo, avatar: r.peer_avatar },
                ultima,
                unread: Number(r.unread),
                status: r.status, // 'PENDENTE' | 'ACEITA'
                requestedByMe: Number(r.requested_by) === Number(userId),
            });
        }
        return lista;
    },
};
