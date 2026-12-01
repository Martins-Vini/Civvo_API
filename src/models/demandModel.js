import { pool } from '../config/conexao.js';

export class DemandError extends Error {
    constructor(mensagem, status = 400) {
        super(mensagem);
        this.status = status;
    }
}

const STATUS_VALIDOS = ['A FAZER', 'EM ARRECADAÇÃO', 'CONCLUIDO'];
const PRIORIDADES_VALIDAS = ['BAIXA', 'MEDIA', 'ALTA'];

function validarTitulo(titulo) {
    const t = String(titulo || '').trim();
    if (!t) throw new DemandError('Informe um título para a demanda.');
    if (t.length > 255) throw new DemandError('O título pode ter no máximo 255 caracteres.');
    return t;
}

function validarStatus(status) {
    if (status === undefined) return undefined;
    if (!STATUS_VALIDOS.includes(status)) {
        throw new DemandError(`Status inválido. Use um de: ${STATUS_VALIDOS.join(', ')}.`);
    }
    return status;
}

function validarPrioridade(p) {
    if (p === undefined) return undefined;
    if (!PRIORIDADES_VALIDAS.includes(p)) {
        throw new DemandError(`Prioridade inválida. Use uma de: ${PRIORIDADES_VALIDAS.join(', ')}.`);
    }
    return p;
}

/* valor em R$ opcional: vazio vira null; negativo ou inválido dá erro */
function validarValor(v) {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new DemandError('Informe um valor em R$ válido (zero ou maior).');
    return Math.round(n * 100) / 100;
}

export const DemandModel = {
    STATUS_VALIDOS,
    PRIORIDADES_VALIDAS,

    /* todas as demandas ativas da ONG, já ordenadas por coluna (status) e posição (ordem) */
    async listar(ongId) {
        const [rows] = await pool.query(
            `SELECT id, titulo, descricao, prioridade, status, responsavel, prazo, meta_valor, valor_atual, ordem, created_at, updated_at
               FROM DEMANDS
              WHERE ong_id = ? AND is_active = TRUE
              ORDER BY status, ordem, id`,
            [ongId]
        );
        return rows;
    },

    async buscar(ongId, id) {
        const [rows] = await pool.query(
            `SELECT id, titulo, descricao, prioridade, status, responsavel, prazo, meta_valor, valor_atual, ordem, created_at, updated_at
               FROM DEMANDS WHERE id = ? AND ong_id = ? AND is_active = TRUE`,
            [id, ongId]
        );
        if (!rows.length) throw new DemandError('Demanda não encontrada.', 404);
        return rows[0];
    },

    async criar(ongId, dados) {
        const titulo = validarTitulo(dados.titulo);
        const descricao = dados.descricao != null ? String(dados.descricao).slice(0, 5000) : null;
        const prioridade = validarPrioridade(dados.prioridade) || 'MEDIA';
        const responsavel = dados.responsavel ? String(dados.responsavel).trim().slice(0, 150) : null;
        const prazo = dados.prazo || null;
        const meta_valor = validarValor(dados.meta_valor);
        const valor_atual = validarValor(dados.valor_atual) || 0;

        /* nova demanda sempre entra no fim da coluna "A FAZER" */
        const [maxRow] = await pool.query(
            `SELECT COALESCE(MAX(ordem), -1) AS maxOrdem FROM DEMANDS
              WHERE ong_id = ? AND status = 'A FAZER' AND is_active = TRUE`,
            [ongId]
        );
        const ordem = Number(maxRow[0].maxOrdem) + 1;

        const [r] = await pool.query(
            `INSERT INTO DEMANDS (ong_id, titulo, descricao, prioridade, status, responsavel, prazo, meta_valor, valor_atual, ordem)
             VALUES (?, ?, ?, ?, 'A FAZER', ?, ?, ?, ?, ?)`,
            [ongId, titulo, descricao, prioridade, responsavel, prazo, meta_valor, valor_atual, ordem]
        );
        return this.buscar(ongId, r.insertId);
    },

    /* edita campos do card, sem mexer em status/ordem (isso é papel de mover()) */
    async atualizar(ongId, id, dados) {
        await this.buscar(ongId, id); // garante que existe e é dessa ONG

        const campos = [];
        const valores = [];

        if (dados.titulo !== undefined) { campos.push('titulo = ?'); valores.push(validarTitulo(dados.titulo)); }
        if (dados.descricao !== undefined) { campos.push('descricao = ?'); valores.push(dados.descricao ? String(dados.descricao).slice(0, 5000) : null); }
        if (dados.prioridade !== undefined) { campos.push('prioridade = ?'); valores.push(validarPrioridade(dados.prioridade)); }
        if (dados.responsavel !== undefined) { campos.push('responsavel = ?'); valores.push(dados.responsavel ? String(dados.responsavel).trim().slice(0, 150) : null); }
        if (dados.prazo !== undefined) { campos.push('prazo = ?'); valores.push(dados.prazo || null); }
        if (dados.meta_valor !== undefined) { campos.push('meta_valor = ?'); valores.push(validarValor(dados.meta_valor)); }
        if (dados.valor_atual !== undefined) { campos.push('valor_atual = ?'); valores.push(validarValor(dados.valor_atual) || 0); }

        if (!campos.length) return this.buscar(ongId, id);

        valores.push(id, ongId);
        await pool.query(`UPDATE DEMANDS SET ${campos.join(', ')} WHERE id = ? AND ong_id = ?`, valores);
        return this.buscar(ongId, id);
    },

    /* move o card (drag-and-drop): muda de coluna (se for o caso) e reordena os vizinhos,
       igual o Trello faz quando você solta o card numa posição específica da lista */
    async mover(ongId, id, novoStatus, novaOrdem) {
        const status = validarStatus(novoStatus);
        if (!status) throw new DemandError('Informe o status de destino.');

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            const [atual] = await conn.query(
                'SELECT status, ordem FROM DEMANDS WHERE id = ? AND ong_id = ? AND is_active = TRUE FOR UPDATE',
                [id, ongId]
            );
            if (!atual.length) throw new DemandError('Demanda não encontrada.', 404);

            const origem = atual[0].status;
            const posicao = Math.max(0, Number(novaOrdem) || 0);

            /* abre espaço na coluna de destino a partir da posição escolhida */
            await conn.query(
                `UPDATE DEMANDS SET ordem = ordem + 1
                  WHERE ong_id = ? AND status = ? AND ordem >= ? AND id != ?`,
                [ongId, status, posicao, id]
            );

            await conn.query(
                `UPDATE DEMANDS SET status = ?, ordem = ? WHERE id = ? AND ong_id = ?`,
                [status, posicao, id, ongId]
            );

            /* fecha o buraco deixado na coluna de origem, só quando mudou de coluna de verdade */
            if (origem !== status) {
                await conn.query(
                    `UPDATE DEMANDS SET ordem = ordem - 1 WHERE ong_id = ? AND status = ? AND ordem > ?`,
                    [ongId, origem, atual[0].ordem]
                );
            }

            await conn.commit();
        } catch (e) {
            await conn.rollback();
            throw e;
        } finally {
            conn.release();
        }

        return this.buscar(ongId, id);
    },

    /* exclusão lógica (is_active = FALSE), no mesmo padrão já usado no resto do projeto */
    async excluir(ongId, id) {
        await this.buscar(ongId, id);
        await pool.query('UPDATE DEMANDS SET is_active = FALSE WHERE id = ? AND ong_id = ?', [id, ongId]);
    },
};