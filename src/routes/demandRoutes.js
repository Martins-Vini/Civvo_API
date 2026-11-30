import { Router } from 'express';
import { DemandController } from '../controllers/demandController.js';
import { verificarAutenticacaoOng } from '../middlewares/authOngMiddleware.js';

const router = Router();

/* todas as rotas de demandas são exclusivas da ONG logada */
router.get('/', verificarAutenticacaoOng, DemandController.listar);
router.post('/', verificarAutenticacaoOng, DemandController.criar);
router.put('/:id/mover', verificarAutenticacaoOng, DemandController.mover);
router.put('/:id', verificarAutenticacaoOng, DemandController.atualizar);
router.delete('/:id', verificarAutenticacaoOng, DemandController.excluir);

export default router;