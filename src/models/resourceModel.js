import { pool } from '../config/conexao.js';

export class ResourceError extends Error {
    constructor(mensagem, status = 400) {
        super(mensagem);
        this.status = status;
    }
}

const STATUS_VALIDOS = ['DISPONÍVEL', 'EM_USO', 'ESGOTADO'];
const TIPOS_MOVIMENTO = ['ENTRADA', 'SAIDA', 'AJUSTE'];

function validarNome(v) {
    const t = String(v || '').trim();
    if (!t) throw new ResourceError('Informe o nome do item.');
    if (t.length > 255) throw new ResourceError('O nome pode ter no máximo 255 caracteres.');
    return t;
}

function validarCategoria(v) {
    const t = String(v || '').trim();
    if (!t) throw new ResourceError('Informe a categoria do item.');
    if (t.length > 100) throw new ResourceError('A categoria pode ter no máximo 100 caracteres.');
    return t;
}

/* status é recalculado sozinho a partir da quantidade — a ONG só escolhe manualmente "EM_USO" */
function statusPorQuantidade(quantidade, statusManual) {
    if (quantidade <= 0) return 'ESGOTADO';
    if (statusManual === 'EM_USO') return 'EM_USO';
    return 'DISPONÍVEL';
}

export const ResourceModel = {
    STATUS_VALIDOS,
    TIPOS_MOVIMENTO,

    async listar(ongId) {
        const [rows] = await pool.query(
            `SELECT id, nome_item, categoria, quantidade, unidade_medida, quantidade_minima,
                    local_armazenamento, status, created_at, updated_at
               FROM ONG_RESOURCES
              WHERE ong_id = ?
              ORDER BY categoria, nome_item`,
            [ongId]
        );
        return rows;
    },

    async buscar(ongId, id) {
        const [rows] = await pool.query(
            `SELECT id, nome_item, categoria, quantidade, unidade_medida, quantidade_minima,
                    local_armazenamento, status, created_at, updated_at
               FROM ONG_RESOURCES WHERE id = ? AND ong_id = ?`,
            [id, ongId]
        );
        if (!rows.length) throw new ResourceError('Item não encontrado.', 404);
        return rows[0];
    },

    async criar(ongId, dados) {
        const nome_item = validarNome(dados.nome_item);
        const categoria = validarCategoria(dados.categoria);
        const unidade_medida = String(dados.unidade_medida || 'unidades').trim().slice(0, 50);
        const quantidade_minima = Math.max(0, Number(dados.quantidade_minima) || 0);
        const local_armazenamento = dados.local_armazenamento ? String(dados.local_armazenamento).trim().slice(0, 150) : null;
        const quantidadeInicial = Math.max(0, Number(dados.quantidade) || 0);
        const status = statusPorQuantidade(quantidadeInicial, dados.status);

        const [r] = await pool.query(
            `INSERT INTO ONG_RESOURCES
                (ong_id, nome_item, categoria, quantidade, unidade_medida, quantidade_minima, local_armazenamento, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [ongId, nome_item, categoria, quantidadeInicial, unidade_medida, quantidade_minima, local_armazenamento, status]
        );

        if (quantidadeInicial > 0) {
            await pool.query(
                `INSERT INTO ONG_RESOURCE_MOVEMENTS (resource_id, tipo, quantidade, motivo) VALUES (?, 'ENTRADA', ?, 'Cadastro inicial do item')`,
                [r.insertId, quantidadeInicial]
            );
        }

        return this.buscar(ongId, r.insertId);
    },

    /* edita os dados cadastrais do item (não mexe na quantidade: isso é papel de movimentar()) */
    async atualizar(ongId, id, dados) {
        await this.buscar(ongId, id);

        const campos = [];
        const valores = [];

        if (dados.nome_item !== undefined) { campos.push('nome_item = ?'); valores.push(validarNome(dados.nome_item)); }
        if (dados.categoria !== undefined) { campos.push('categoria = ?'); valores.push(validarCategoria(dados.categoria)); }
        if (dados.unidade_medida !== undefined) { campos.push('unidade_medida = ?'); valores.push(String(dados.unidade_medida).trim().slice(0, 50) || 'unidades'); }
        if (dados.quantidade_minima !== undefined) { campos.push('quantidade_minima = ?'); valores.push(Math.max(0, Number(dados.quantidade_minima) || 0)); }
        if (dados.local_armazenamento !== undefined) { campos.push('local_armazenamento = ?'); valores.push(dados.local_armazenamento ? String(dados.local_armazenamento).trim().slice(0, 150) : null); }
        if (dados.status !== undefined && dados.status === 'EM_USO') { campos.push('status = ?'); valores.push('EM_USO'); }

        if (!campos.length) return this.buscar(ongId, id);

        valores.push(id, ongId);
        await pool.query(`UPDATE ONG_RESOURCES SET ${campos.join(', ')} WHERE id = ? AND ong_id = ?`, valores);
        return this.buscar(ongId, id);
    },

    /* entrada/saída/ajuste de estoque: grava o histórico e atualiza o saldo + status numa transação só */
    async movimentar(ongId, id, tipo, quantidade, motivo) {
        if (!TIPOS_MOVIMENTO.includes(tipo)) {
            throw new ResourceError(`Tipo de movimento inválido. Use um de: ${TIPOS_MOVIMENTO.join(', ')}.`);
        }
        const qtd = Number(quantidade);
        if (!Number.isFinite(qtd) || qtd <= 0) throw new ResourceError('Informe uma quantidade maior que zero.');

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            const [rows] = await conn.query(
                'SELECT quantidade, status FROM ONG_RESOURCES WHERE id = ? AND ong_id = ? FOR UPDATE',
                [id, ongId]
            );
            if (!rows.length) throw new ResourceError('Item não encontrado.', 404);

            const atual = Number(rows[0].quantidade);
            let novaQuantidade;
            if (tipo === 'ENTRADA') novaQuantidade = atual + qtd;
            else if (tipo === 'SAIDA') novaQuantidade = atual - qtd;
            else novaQuantidade = qtd; // AJUSTE define o saldo exato

            if (novaQuantidade < 0) throw new ResourceError('Essa saída deixaria o estoque negativo.');

            const novoStatus = statusPorQuantidade(novaQuantidade, rows[0].status);

            await conn.query('UPDATE ONG_RESOURCES SET quantidade = ?, status = ? WHERE id = ? AND ong_id = ?', [novaQuantidade, novoStatus, id, ongId]);
            await conn.query(
                'INSERT INTO ONG_RESOURCE_MOVEMENTS (resource_id, tipo, quantidade, motivo) VALUES (?, ?, ?, ?)',
                [id, tipo, qtd, motivo ? String(motivo).trim().slice(0, 255) : null]
            );

            await conn.commit();
        } catch (e) {
            await conn.rollback();
            throw e;
        } finally {
            conn.release();
        }

        return this.buscar(ongId, id);
    },

    async historico(ongId, id) {
        await this.buscar(ongId, id); // confere que o item é dessa ONG
        const [rows] = await pool.query(
            `SELECT id, tipo, quantidade, motivo, created_at
               FROM ONG_RESOURCE_MOVEMENTS WHERE resource_id = ? ORDER BY created_at DESC, id DESC LIMIT 100`,
            [id]
        );
        return rows;
    },

    async excluir(ongId, id) {
        await this.buscar(ongId, id);
        await pool.query('DELETE FROM ONG_RESOURCES WHERE id = ? AND ong_id = ?', [id, ongId]);
    },
};