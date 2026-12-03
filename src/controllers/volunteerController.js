import { VolunteerModel, VolunteerError } from '../models/volunteerModel.js';

function responderErro(res, error, padrao) {
    if (error instanceof VolunteerError) return res.status(error.status).json({ error: error.message });
    console.error(padrao, error);
    return res.status(500).json({ error: padrao });
}

export class VolunteerController {
    /* GET /api/volunteers */
    static async listar(req, res) {
        try {
            return res.status(200).json(await VolunteerModel.listar(req.ongProfileId));
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar voluntários.');
        }
    }

    /* DELETE /api/volunteers/:id  (id da inscrição) */
    static async remover(req, res) {
        try {
            const id = Number(req.params.id);
            if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Inscrição inválida.' });
            await VolunteerModel.remover(req.ongProfileId, id);
            return res.status(200).json({ message: 'Voluntário removido da vaga.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao remover voluntário.');
        }
    }
}