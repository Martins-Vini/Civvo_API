/* Cria (ou atualiza) os administradores direto no banco.
 *
 *   1) rode antes a migração:  migracao_admin.sql
 *   2) edite a lista ADMINS abaixo (e-mail, senha, nome e nível)
 *   3) rode:                   node gerarAdmin.js
 *
 * Pode rodar de novo quando quiser: se o e-mail já existir como ADMIN, a senha e os dados são
 * atualizados (nada é apagado). Cada admin também ganha um perfil público (tabela ONGS_PROFILES
 * com is_admin = TRUE), que é onde ele publica Momentos e diálogos, e onde aparece o selo laranja.
 *
 * ATENÇÃO: este arquivo guarda senhas. Não suba para o GitHub com as senhas reais
 * (coloque gerarAdmin.js no .gitignore ou troque as senhas depois de rodar).
 */
import bcrypt from 'bcrypt';
import { pool } from './src/config/conexao.js';

const ADMINS = [
    {
        email: 'superadmin@civvo.org',
        senha: 'SenhaSuperAdmin123',
        nome: 'Roberto Alves',
        cargo: 'Coordenador Geral Civvo',
        nivel: 'SUPER ADMIN', // 'SUPER ADMIN' | 'COMPLIANCE' | 'MODERADOR'
    },
    // { email: 'moderacao@civvo.org', senha: 'OutraSenhaForte456', nome: 'Equipe de Moderação', cargo: 'Moderação', nivel: 'MODERADOR' },
];

const NIVEIS = ['SUPER ADMIN', 'COMPLIANCE', 'MODERADOR'];

function validar(a) {
    if (!/^\S+@\S+\.\S+$/.test(a.email || '')) throw new Error(`E-mail inválido: ${a.email}`);
    if (!a.senha || a.senha.length < 10) throw new Error(`${a.email}: use uma senha com pelo menos 10 caracteres.`);
    if (!a.nome) throw new Error(`${a.email}: informe o nome.`);
    if (!NIVEIS.includes(a.nivel)) throw new Error(`${a.email}: nível inválido (${a.nivel}). Use ${NIVEIS.join(', ')}.`);
}

async function garantirAdmin(a) {
    const email = a.email.trim().toLowerCase();
    const hash = await bcrypt.hash(a.senha, 12);
    const conn = await pool.getConnection();

    try {
        await conn.beginTransaction();

        const [achou] = await conn.query('SELECT id, user_type FROM USERS WHERE email = ?', [email]);
        let userId;
        let acao;

        if (achou.length) {
            if (achou[0].user_type !== 'ADMIN') {
                throw new Error(`${email} já é uma conta de ${achou[0].user_type}. Use outro e-mail para o admin.`);
            }
            userId = achou[0].id;
            await conn.query('UPDATE USERS SET password_hash = ?, is_active = TRUE WHERE id = ?', [hash, userId]);
            acao = 'atualizado';
        } else {
            const [r] = await conn.query(
                `INSERT INTO USERS (email, password_hash, user_type, is_active) VALUES (?, ?, 'ADMIN', TRUE)`,
                [email, hash]
            );
            userId = r.insertId;
            acao = 'criado';
        }

        const [perfil] = await conn.query('SELECT id FROM ADMIN_PROFILES WHERE user_id = ?', [userId]);
        if (perfil.length) {
            await conn.query(
                'UPDATE ADMIN_PROFILES SET nome_completo = ?, cargo = ?, role_level = ?, is_active = TRUE WHERE user_id = ?',
                [a.nome, a.cargo || null, a.nivel, userId]
            );
        } else {
            await conn.query(
                `INSERT INTO ADMIN_PROFILES (user_id, nome_completo, cargo, role_level, is_active) VALUES (?, ?, ?, ?, TRUE)`,
                [userId, a.nome, a.cargo || null, a.nivel]
            );
        }

        /* perfil público do admin (não sobrescreve nome/foto se ele já editou) */
        const [pub] = await conn.query('SELECT id FROM ONGS_PROFILES WHERE user_id = ?', [userId]);
        if (pub.length) {
            await conn.query('UPDATE ONGS_PROFILES SET is_admin = TRUE, is_active = TRUE WHERE user_id = ?', [userId]);
        } else {
            await conn.query(
                `INSERT INTO ONGS_PROFILES (user_id, cnpj, razao_social, nome_fantasia, is_admin, is_active)
                 VALUES (?, ?, ?, ?, TRUE, TRUE)`,
                [userId, `ADM${String(userId).padStart(8, '0')}`, `Administração Civvo - ${a.nome}`, a.nome]
            );
        }

        await conn.commit();
        return { email, userId, acao, nivel: a.nivel };
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}

async function main() {
    try {
        const [col] = await pool.query(
            `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ONGS_PROFILES' AND COLUMN_NAME = 'is_admin'`
        );
        if (!col[0].n) throw new Error('Rode antes a migração migracao_admin.sql (falta a coluna ONGS_PROFILES.is_admin).');

        ADMINS.forEach(validar);

        for (const a of ADMINS) {
            const r = await garantirAdmin(a);
            console.log(`✅ Admin ${r.acao}: ${r.email} (${r.nivel}), USERS.id = ${r.userId}`);
        }
        console.log('👉 Faça login em POST /api/admin/login com { "email": ..., "password": ... }');
        process.exitCode = 0;
    } catch (error) {
        console.error('❌ Erro ao gerar admins:', error.message || error);
        process.exitCode = 1;
    } finally {
        await pool.end().catch(() => {});
        process.exit();
    }
}

main();