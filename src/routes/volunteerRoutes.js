import { Router } from 'express';
import { VolunteerController } from '../controllers/volunteerController.js';
import { verificarAutenticacaoOng } from '../middlewares/authOngMiddleware.js';

const router = Router();

/* exclusivo da ONG logada */
router.get('/', verificarAutenticacaoOng, VolunteerController.listar);
router.delete('/:id', verificarAutenticacaoOng, VolunteerController.remover);

export default router;