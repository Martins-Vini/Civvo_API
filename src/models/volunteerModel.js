import { pool } from '../config/conexao.js';

export class VolunteerError extends Error {
    constructor(mensagem, status = 400) {
        super(mensagem);
        this.status = status;
    }
}

/* Remover um voluntário = exclusão lógica: status passa a 'REJEITADO' (valor que já existe no ENUM).
   A linha continua no banco; telas, contagem de vagas e histórico passam a ignorá-la. */
export const VolunteerModel = {
    /* tudo que a ONG precisa numa chamada só: as vagas dela e quem se inscreveu em cada uma */
    async listar(ongId) {
        const [vagas] = await pool.query(
            `SELECT p.id AS post_id, p.caption, p.created_at, v.vagas_disponiveis, v.data_limite_inscricao,
                    (SELECT COUNT(*) FROM VOLUNTEER_APPLICATIONS va
                      WHERE va.post_id = p.id AND va.status <> 'REJEITADO') AS inscritos
               FROM POSTS p
               JOIN VOLUNTARIADO_DETAILS v ON v.post_id = p.id
              WHERE p.ong_id = ? AND p.is_active = TRUE AND v.is_active = TRUE
              ORDER BY p.created_at DESC`,
            [ongId]
        );

        const [voluntarios] = await pool.query(
            `SELECT va.id, va.status, va.created_at AS inscrito_em, va.user_id,
                    dp.nome, dp.sobrenome, dp.apelido_unico, dp.avatar_url,
                    p.id AS post_id, p.caption AS post_caption
               FROM VOLUNTEER_APPLICATIONS va
               JOIN POSTS p ON p.id = va.post_id
               JOIN VOLUNTARIADO_DETAILS v ON v.post_id = p.id
               JOIN USERS u ON u.id = va.user_id
               LEFT JOIN DOADORES_PROFILES dp ON dp.user_id = va.user_id
              WHERE p.ong_id = ? AND p.is_active = TRUE AND v.is_active = TRUE
                AND va.status <> 'REJEITADO' AND u.is_active = TRUE
              ORDER BY va.created_at DESC`,
            [ongId]
        );

        return {
            vagas: vagas.map((v) => ({ ...v, inscritos: Number(v.inscritos) })),
            voluntarios: voluntarios.map((r) => ({
                ...r,
                nome_completo: [r.nome, r.sobrenome].filter(Boolean).join(' ') || 'Voluntário',
            })),
        };
    },

    /* só remove inscrição de vaga que pertence à ONG logada; avisa o voluntário na mesma transação,
       então ou acontece tudo (remoção + aviso) ou nada */
    async remover(ongId, applicationId) {
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            const [rows] = await conn.query(
                `SELECT va.id, va.user_id, va.post_id FROM VOLUNTEER_APPLICATIONS va
                   JOIN POSTS p ON p.id = va.post_id
                  WHERE va.id = ? AND p.ong_id = ? AND va.status <> 'REJEITADO'
                  FOR UPDATE`,
                [applicationId, ongId]
            );
            if (!rows.length) throw new VolunteerError('Inscrição não encontrada.', 404);
            const insc = rows[0];

            await conn.query(`UPDATE VOLUNTEER_APPLICATIONS SET status = 'REJEITADO' WHERE id = ?`, [applicationId]);

            /* aviso para o voluntário (tela de Avisos): ONG que removeu + vaga */
            await conn.query(
                `INSERT INTO NOTIFICATIONS (user_id, type, ong_id, post_id) VALUES (?, 'VOLUNTARIO_REMOVIDO', ?, ?)`,
                [insc.user_id, ongId, insc.post_id]
            );

            await conn.commit();
        } catch (e) {
            await conn.rollback();
            throw e;
        } finally {
            conn.release();
        }
    },
};