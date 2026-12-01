import { Router } from 'express';
import { FinanceController } from '../controllers/financeController.js';
import { verificarAutenticacaoOng } from '../middlewares/authOngMiddleware.js';

const router = Router();

router.get('/resumo', verificarAutenticacaoOng, FinanceController.resumo);
router.get('/serie', verificarAutenticacaoOng, FinanceController.serie);
router.get('/saidas-por-categoria', verificarAutenticacaoOng, FinanceController.saidasPorCategoria);
router.get('/entradas-por-origem', verificarAutenticacaoOng, FinanceController.entradasPorOrigem);
router.get('/lancamentos', verificarAutenticacaoOng, FinanceController.listarLancamentos);
router.post('/lancamentos', verificarAutenticacaoOng, FinanceController.criarLancamento);
router.delete('/lancamentos/:id', verificarAutenticacaoOng, FinanceController.excluirLancamento);

export default router;