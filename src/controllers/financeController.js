import { FinanceModel, FinanceError } from '../models/financeModel.js';

function responderErro(res, error, padrao) {
    if (error instanceof FinanceError) return res.status(error.status).json({ error: error.message });
    console.error(padrao, error);
    return res.status(500).json({ error: padrao });
}

const periodo = (req) => ({ inicio: req.query.inicio, fim: req.query.fim });

export class FinanceController {
    static async resumo(req, res) {
        try {
            const { inicio, fim } = periodo(req);
            return res.status(200).json(await FinanceModel.resumo(req.ongProfileId, inicio, fim));
        } catch (error) {
            return responderErro(res, error, 'Erro ao buscar o resumo financeiro.');
        }
    }

    static async serie(req, res) {
        try {
            const { inicio, fim } = periodo(req);
            return res.status(200).json({ serie: await FinanceModel.serieTemporal(req.ongProfileId, inicio, fim) });
        } catch (error) {
            return responderErro(res, error, 'Erro ao buscar a série temporal.');
        }
    }

    static async saidasPorCategoria(req, res) {
        try {
            const { inicio, fim } = periodo(req);
            return res.status(200).json({ categorias: await FinanceModel.saidasPorCategoria(req.ongProfileId, inicio, fim) });
        } catch (error) {
            return responderErro(res, error, 'Erro ao buscar saídas por categoria.');
        }
    }

    static async entradasPorOrigem(req, res) {
        try {
            const { inicio, fim } = periodo(req);
            return res.status(200).json({ origens: await FinanceModel.entradasPorOrigem(req.ongProfileId, inicio, fim) });
        } catch (error) {
            return responderErro(res, error, 'Erro ao buscar entradas por origem.');
        }
    }

    static async listarLancamentos(req, res) {
        try {
            const { inicio, fim } = periodo(req);
            return res.status(200).json({ lancamentos: await FinanceModel.listarLancamentos(req.ongProfileId, inicio, fim) });
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar lançamentos.');
        }
    }

    static async criarLancamento(req, res) {
        try {
            const lancamento = await FinanceModel.criarLancamento(req.ongProfileId, req.body || {});
            return res.status(201).json({ lancamento });
        } catch (error) {
            return responderErro(res, error, 'Erro ao criar lançamento.');
        }
    }

    static async excluirLancamento(req, res) {
        try {
            await FinanceModel.excluirLancamento(req.ongProfileId, Number(req.params.id));
            return res.status(200).json({ message: 'Lançamento excluído.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao excluir lançamento.');
        }
    }
}