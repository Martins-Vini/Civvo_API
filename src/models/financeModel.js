import { pool } from '../config/conexao.js';

export class FinanceError extends Error {
    constructor(mensagem, status = 400) {
        super(mensagem);
        this.status = status;
    }
}

const TIPOS_VALIDOS = ['RECEITA', 'DESPESA'];

function validarCategoria(v) {
    const t = String(v || '').trim();
    if (!t) throw new FinanceError('Informe a categoria.');
    if (t.length > 100) throw new FinanceError('A categoria pode ter no máximo 100 caracteres.');
    return t;
}

function validarValor(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new FinanceError('Informe um valor maior que zero.');
    return Math.round(n * 100) / 100;
}

function validarData(v) {
    const d = String(v || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new FinanceError('Data inválida.');
    return d;
}

/* intervalo padrão: mês atual, se o front não mandar nada */
function intervaloPadrao(inicio, fim) {
    const hoje = new Date();
    const i = inicio || new Date(hoje.getFullYear(), hoje.getMonth(), 1).toISOString().slice(0, 10);
    const f = fim || new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).toISOString().slice(0, 10);
    return { inicio: i, fim: f };
}

export const FinanceModel = {
    TIPOS_VALIDOS,

    async listarLancamentos(ongId, inicio, fim) {
        const { inicio: i, fim: f } = intervaloPadrao(inicio, fim);
        const [rows] = await pool.query(
            `SELECT id, tipo, categoria, valor, descricao, data_transacao, created_at
               FROM ONG_FINANCIAL_RECORDS
              WHERE ong_id = ? AND data_transacao BETWEEN ? AND ?
              ORDER BY data_transacao DESC, id DESC`,
            [ongId, i, f]
        );
        return rows;
    },

    async criarLancamento(ongId, dados) {
        const tipo = TIPOS_VALIDOS.includes(dados.tipo) ? dados.tipo : null;
        if (!tipo) throw new FinanceError(`Tipo inválido. Use um de: ${TIPOS_VALIDOS.join(', ')}.`);
        const categoria = validarCategoria(dados.categoria);
        const valor = validarValor(dados.valor);
        const data_transacao = validarData(dados.data_transacao || new Date().toISOString().slice(0, 10));
        const descricao = dados.descricao ? String(dados.descricao).slice(0, 2000) : null;

        const [r] = await pool.query(
            `INSERT INTO ONG_FINANCIAL_RECORDS (ong_id, tipo, categoria, valor, descricao, data_transacao)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [ongId, tipo, categoria, valor, descricao, data_transacao]
        );
        const [rows] = await pool.query(
            'SELECT id, tipo, categoria, valor, descricao, data_transacao, created_at FROM ONG_FINANCIAL_RECORDS WHERE id = ?',
            [r.insertId]
        );
        return rows[0];
    },

    async excluirLancamento(ongId, id) {
        const [r] = await pool.query('DELETE FROM ONG_FINANCIAL_RECORDS WHERE id = ? AND ong_id = ?', [id, ongId]);
        if (!r.affectedRows) throw new FinanceError('Lançamento não encontrado.', 404);
    },

    /* cards de resumo do topo: doações (automáticas, via DONATIONS) + lançamentos manuais,
       no período escolhido, comparado ao período anterior de mesmo tamanho */
    async resumo(ongId, inicio, fim) {
        const { inicio: i, fim: f } = intervaloPadrao(inicio, fim);

        const dias = Math.max(1, Math.round((new Date(f) - new Date(i)) / 86400000) + 1);
        const fimAnterior = new Date(new Date(i).getTime() - 86400000).toISOString().slice(0, 10);
        const inicioAnterior = new Date(new Date(i).getTime() - dias * 86400000).toISOString().slice(0, 10);

        const totaisDoPeriodo = async (ini, fimP) => {
            const [[d]] = await pool.query(
                `SELECT COALESCE(SUM(amount),0) AS total FROM DONATIONS
                  WHERE ong_id=? AND status='APROVADO' AND DATE(created_at) BETWEEN ? AND ?`,
                [ongId, ini, fimP]
            );
            const [[r]] = await pool.query(
                `SELECT COALESCE(SUM(valor),0) AS total FROM ONG_FINANCIAL_RECORDS
                  WHERE ong_id=? AND tipo='RECEITA' AND data_transacao BETWEEN ? AND ?`,
                [ongId, ini, fimP]
            );
            const [[dsp]] = await pool.query(
                `SELECT COALESCE(SUM(valor),0) AS total FROM ONG_FINANCIAL_RECORDS
                  WHERE ong_id=? AND tipo='DESPESA' AND data_transacao BETWEEN ? AND ?`,
                [ongId, ini, fimP]
            );
            return { doacoes: Number(d.total), receitasManuais: Number(r.total), despesas: Number(dsp.total) };
        };

        const atual = await totaisDoPeriodo(i, f);
        const anterior = await totaisDoPeriodo(inicioAnterior, fimAnterior);

        const [[saldoGeral]] = await pool.query(
            `SELECT
                (SELECT COALESCE(SUM(amount),0) FROM DONATIONS WHERE ong_id=? AND status='APROVADO') +
                (SELECT COALESCE(SUM(valor),0) FROM ONG_FINANCIAL_RECORDS WHERE ong_id=? AND tipo='RECEITA') -
                (SELECT COALESCE(SUM(valor),0) FROM ONG_FINANCIAL_RECORDS WHERE ong_id=? AND tipo='DESPESA')
              AS saldo`,
            [ongId, ongId, ongId]
        );

        const entradasAtual = atual.doacoes + atual.receitasManuais;
        const entradasAnterior = anterior.doacoes + anterior.receitasManuais;
        const variacao = entradasAnterior > 0 ? ((entradasAtual - entradasAnterior) / entradasAnterior) * 100 : null;

        return {
            periodo: { inicio: i, fim: f },
            saldo_geral: Number(saldoGeral.saldo),
            entradas: entradasAtual,
            saidas: atual.despesas,
            doacoes: atual.doacoes,
            receitas_manuais: atual.receitasManuais,
            variacao_percentual: variacao,
        };
    },

    /* série diária (entradas x saídas), para o gráfico de linha */
    async serieTemporal(ongId, inicio, fim) {
        const { inicio: i, fim: f } = intervaloPadrao(inicio, fim);

        const [doacoes] = await pool.query(
            `SELECT DATE(created_at) AS dia, SUM(amount) AS total
               FROM DONATIONS WHERE ong_id=? AND status='APROVADO' AND DATE(created_at) BETWEEN ? AND ?
              GROUP BY DATE(created_at)`,
            [ongId, i, f]
        );
        const [lancamentos] = await pool.query(
            `SELECT data_transacao AS dia, tipo, SUM(valor) AS total
               FROM ONG_FINANCIAL_RECORDS WHERE ong_id=? AND data_transacao BETWEEN ? AND ?
              GROUP BY data_transacao, tipo`,
            [ongId, i, f]
        );

        const chave = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
        const porDia = new Map();

        doacoes.forEach((r) => {
            const k = chave(r.dia);
            const atual = porDia.get(k) || { entradas: 0, saidas: 0 };
            atual.entradas += Number(r.total);
            porDia.set(k, atual);
        });
        lancamentos.forEach((r) => {
            const k = chave(r.dia);
            const atual = porDia.get(k) || { entradas: 0, saidas: 0 };
            if (r.tipo === 'RECEITA') atual.entradas += Number(r.total);
            else atual.saidas += Number(r.total);
            porDia.set(k, atual);
        });

        return [...porDia.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([dia, v]) => ({ dia, entradas: v.entradas, saidas: v.saidas }));
    },

    /* saídas agrupadas por categoria, para o gráfico de rosca */
    async saidasPorCategoria(ongId, inicio, fim) {
        const { inicio: i, fim: f } = intervaloPadrao(inicio, fim);
        const [rows] = await pool.query(
            `SELECT categoria, SUM(valor) AS total
               FROM ONG_FINANCIAL_RECORDS
              WHERE ong_id = ? AND tipo = 'DESPESA' AND data_transacao BETWEEN ? AND ?
              GROUP BY categoria
              ORDER BY total DESC`,
            [ongId, i, f]
        );
        return rows.map((r) => ({ categoria: r.categoria, total: Number(r.total) }));
    },

    /* entradas por origem: doações automáticas (via DONATIONS) vs. receitas lançadas manualmente */
    async entradasPorOrigem(ongId, inicio, fim) {
        const { inicio: i, fim: f } = intervaloPadrao(inicio, fim);
        const [[doacoes]] = await pool.query(
            `SELECT COALESCE(SUM(amount),0) AS total FROM DONATIONS
              WHERE ong_id=? AND status='APROVADO' AND DATE(created_at) BETWEEN ? AND ?`,
            [ongId, i, f]
        );
        const [manuais] = await pool.query(
            `SELECT categoria, SUM(valor) AS total FROM ONG_FINANCIAL_RECORDS
              WHERE ong_id=? AND tipo='RECEITA' AND data_transacao BETWEEN ? AND ?
              GROUP BY categoria ORDER BY total DESC`,
            [ongId, i, f]
        );
        return [{ origem: 'Doações', total: Number(doacoes.total) }, ...manuais.map((r) => ({ origem: r.categoria, total: Number(r.total) }))];
    },
};