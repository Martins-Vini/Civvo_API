import { Router } from 'express';
import { ResourceController } from '../controllers/resourceController.js';
import { verificarAutenticacaoOng } from '../middlewares/authOngMiddleware.js';

const router = Router();

router.get('/', verificarAutenticacaoOng, ResourceController.listar);
router.post('/', verificarAutenticacaoOng, ResourceController.criar);
router.put('/:id', verificarAutenticacaoOng, ResourceController.atualizar);
router.post('/:id/movimentar', verificarAutenticacaoOng, ResourceController.movimentar);
router.get('/:id/historico', verificarAutenticacaoOng, ResourceController.historico);
router.delete('/:id', verificarAutenticacaoOng, ResourceController.excluir);

export default router;