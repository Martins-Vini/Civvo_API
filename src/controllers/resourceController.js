import { ResourceModel, ResourceError } from '../models/resourceModel.js';

function responderErro(res, error, padrao) {
    if (error instanceof ResourceError) return res.status(error.status).json({ error: error.message });
    console.error(padrao, error);
    return res.status(500).json({ error: padrao });
}

export class ResourceController {
    /* GET /api/resources */
    static async listar(req, res) {
        try {
            const itens = await ResourceModel.listar(req.ongProfileId);
            return res.status(200).json({ itens });
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar itens do estoque.');
        }
    }

    /* POST /api/resources  { nome_item, categoria, quantidade?, unidade_medida?, quantidade_minima?, local_armazenamento? } */
    static async criar(req, res) {
        try {
            const item = await ResourceModel.criar(req.ongProfileId, req.body || {});
            return res.status(201).json({ item });
        } catch (error) {
            return responderErro(res, error, 'Erro ao criar item.');
        }
    }

    /* PUT /api/resources/:id */
    static async atualizar(req, res) {
        try {
            const item = await ResourceModel.atualizar(req.ongProfileId, Number(req.params.id), req.body || {});
            return res.status(200).json({ item });
        } catch (error) {
            return responderErro(res, error, 'Erro ao atualizar item.');
        }
    }

    /* POST /api/resources/:id/movimentar  { tipo: 'ENTRADA'|'SAIDA'|'AJUSTE', quantidade, motivo? } */
    static async movimentar(req, res) {
        try {
            const { tipo, quantidade, motivo } = req.body || {};
            const item = await ResourceModel.movimentar(req.ongProfileId, Number(req.params.id), tipo, quantidade, motivo);
            return res.status(200).json({ item });
        } catch (error) {
            return responderErro(res, error, 'Erro ao registrar movimentação.');
        }
    }

    /* GET /api/resources/:id/historico */
    static async historico(req, res) {
        try {
            const movimentos = await ResourceModel.historico(req.ongProfileId, Number(req.params.id));
            return res.status(200).json({ movimentos });
        } catch (error) {
            return responderErro(res, error, 'Erro ao buscar histórico.');
        }
    }

    /* DELETE /api/resources/:id */
    static async excluir(req, res) {
        try {
            await ResourceModel.excluir(req.ongProfileId, Number(req.params.id));
            return res.status(200).json({ message: 'Item excluído.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao excluir item.');
        }
    }
}