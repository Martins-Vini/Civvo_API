import { DemandModel, DemandError } from '../models/demandModel.js';

function responderErro(res, error, padrao) {
    if (error instanceof DemandError) return res.status(error.status).json({ error: error.message });
    console.error(padrao, error);
    return res.status(500).json({ error: padrao });
}

export class DemandController {
    /* GET /api/demands */
    static async listar(req, res) {
        try {
            const demandas = await DemandModel.listar(req.ongProfileId);
            return res.status(200).json({ demandas });
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar demandas.');
        }
    }

    /* POST /api/demands  { titulo, descricao?, prioridade?, responsavel?, prazo? } */
    static async criar(req, res) {
        try {
            const demanda = await DemandModel.criar(req.ongProfileId, req.body || {});
            return res.status(201).json({ demanda });
        } catch (error) {
            return responderErro(res, error, 'Erro ao criar demanda.');
        }
    }

    /* PUT /api/demands/:id  { titulo?, descricao?, prioridade?, responsavel?, prazo? } */
    static async atualizar(req, res) {
        try {
            const demanda = await DemandModel.atualizar(req.ongProfileId, Number(req.params.id), req.body || {});
            return res.status(200).json({ demanda });
        } catch (error) {
            return responderErro(res, error, 'Erro ao atualizar demanda.');
        }
    }

    /* PUT /api/demands/:id/mover  { status, ordem } — chamado a cada drag-and-drop */
    static async mover(req, res) {
        try {
            const { status, ordem } = req.body || {};
            const demanda = await DemandModel.mover(req.ongProfileId, Number(req.params.id), status, ordem);
            return res.status(200).json({ demanda });
        } catch (error) {
            return responderErro(res, error, 'Erro ao mover demanda.');
        }
    }

    /* DELETE /api/demands/:id */
    static async excluir(req, res) {
        try {
            await DemandModel.excluir(req.ongProfileId, Number(req.params.id));
            return res.status(200).json({ message: 'Demanda excluída.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao excluir demanda.');
        }
    }
}