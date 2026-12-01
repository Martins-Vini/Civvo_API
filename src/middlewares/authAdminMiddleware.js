import jwt from 'jsonwebtoken';
import { pool } from '../config/conexao.js';

/* Sem fallback: um segredo "padrão" conhecido permitiria forjar um token de admin. */
export function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET não está definido no .env');
    return secret;
}

/* rolesPermitidas vazio = qualquer admin. Ex.: verificarAdmin(['SUPER ADMIN']) */
export function verificarAdmin(rolesPermitidas = []) {
    return async (req, res, next) => {
        try {
            const [scheme, token] = (req.headers.authorization || '').split(' ');
            if (!/^Bearer$/i.test(scheme || '') || !token) {
                return res.status(401).json({ error: 'Token de acesso administrativo não fornecido.' });
            }

            let decoded;
            try {
                decoded = jwt.verify(token, getJwtSecret());
            } catch (e) {
                if (e.message?.includes('JWT_SECRET')) throw e;
                return res.status(401).json({ error: 'Token administrativo inválido ou expirado.' });
            }

            if (decoded.userType !== 'ADMIN') {
                return res.status(403).json({ error: 'Acesso negado. Recurso exclusivo para administradores.' });
            }

            /* confere no banco a cada chamada: admin desativado ou rebaixado perde o acesso na hora,
               sem esperar o token de 24h vencer */
            const [rows] = await pool.query(
                `SELECT a.id AS admin_profile_id, a.role_level, o.id AS ong_profile_id
                 FROM USERS u
                 JOIN ADMIN_PROFILES a ON a.user_id = u.id
                 LEFT JOIN ONGS_PROFILES o ON o.user_id = u.id AND o.is_admin = TRUE
                 WHERE u.id = ? AND u.user_type = 'ADMIN' AND u.is_active = TRUE AND a.is_active = TRUE`,
                [decoded.userId]
            );

            if (!rows.length) {
                return res.status(401).json({ error: 'Conta administrativa desativada ou inexistente.' });
            }

            const adm = rows[0];

            if (rolesPermitidas.length > 0 && !rolesPermitidas.includes(adm.role_level)) {
                return res.status(403).json({
                    error: `Acesso negado. Seu nível (${adm.role_level}) não tem permissão para esta operação.`,
                });
            }

            req.userId = decoded.userId;
            req.userType = 'ADMIN';
            req.adminProfileId = adm.admin_profile_id;
            req.adminOngId = adm.ong_profile_id || null;
            req.roleLevel = adm.role_level;

            return next();
        } catch (error) {
            console.error('Erro na verificação do admin:', error);
            return res.status(500).json({ error: 'Erro ao validar acesso administrativo.' });
        }
    };
}