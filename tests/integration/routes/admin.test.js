import { jest, describe, test, expect, beforeEach } from '@jest/globals';
import jwt from 'jsonwebtoken';

const AdminModel = { buscarPorEmail: jest.fn(), criarNovoAdmin: jest.fn() };
class AdminError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'AdminError';
    this.status = status;
  }
}
const pool = { query: jest.fn() };

jest.unstable_mockModule('../../../src/models/adminModel.js', () => ({ default: AdminModel, AdminError }));
jest.unstable_mockModule('../../../src/config/conexao.js', () => ({ pool }));

const { default: AdminController } = await import('../../../src/controllers/adminController.js');
const { verificarAdmin } = await import('../../../src/middlewares/authAdminMiddleware.js');
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() });

describe('AdminController e verificarAdmin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'test-secret';
  });

  test('faz login administrativo e devolve JWT', async () => {
    AdminModel.buscarPorEmail.mockResolvedValue({
      id: 1,
      email: 'admin@civvo.org',
      admin_profile_id: 2,
      ong_profile_id: null,
      user_type: 'ADMIN',
      role_level: 'SUPER ADMIN',
      nome_completo: 'Admin',
      user_active: true,
      admin_active: true,
      password_hash: 'hash',
    });
    const bcrypt = await import('bcrypt');
    jest.spyOn(bcrypt.default, 'compare').mockResolvedValue(true);

    const res = response();
    await AdminController.login({ ip: '127.0.0.1', body: { email: 'admin@civvo.org', password: 'senha' } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].token).toEqual(expect.any(String));
  });

  test('recusa token ausente e token de usuário comum', async () => {
    const res = response();
    const next = jest.fn();
    await verificarAdmin()({ headers: {} }, res, next);
    expect(res.status).toHaveBeenCalledWith(401);

    const token = jwt.sign({ userId: 9, userType: 'DOADOR' }, 'test-secret');
    const res2 = response();
    await verificarAdmin()({ headers: { authorization: `Bearer ${token}` } }, res2, next);
    expect(res2.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  test('aceita administrador ativo com nível permitido', async () => {
    pool.query.mockResolvedValueOnce([[{ admin_profile_id: 2, role_level: 'SUPER ADMIN', ong_profile_id: null }]]);
    const token = jwt.sign({ userId: 1, userType: 'ADMIN' }, 'test-secret');
    const req = { headers: { authorization: `Bearer ${token}` } };
    const next = jest.fn();
    await verificarAdmin(['SUPER ADMIN'])(req, response(), next);
    expect(next).toHaveBeenCalled();
    expect(req.roleLevel).toBe('SUPER ADMIN');
  });
});
