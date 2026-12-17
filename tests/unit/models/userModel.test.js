import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const pool = { query: jest.fn() };
jest.unstable_mockModule('../../../src/config/conexao.js', () => ({ pool }));
const { default: DonorModel } = await import('../../../src/models/donorModel.js');

describe('DonorModel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('procura doador por e-mail', async () => {
    const user = { id: 31, email: 'a@b.com', user_type: 'DOADOR', donor_profile_id: 5 };
    pool.query.mockResolvedValue([[user]]);
    await expect(DonorModel.findByEmail('a@b.com')).resolves.toEqual(user);
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('WHERE u.email = ?'), ['a@b.com']);
  });

  test('atualiza perfil do doador existente', async () => {
    pool.query.mockResolvedValue([{ affectedRows: 1 }]);
    await expect(
      DonorModel.updateProfile(31, { bio: 'Apoiador', redes_sociais: { instagram: '@ana' } })
    ).resolves.toBe(true);
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE DOADORES_PROFILES'),
      expect.arrayContaining(['Apoiador', JSON.stringify({ instagram: '@ana' }), 31])
    );
  });

  test('falha quando perfil do doador não existe', async () => {
    pool.query.mockResolvedValue([{ affectedRows: 0 }]);
    await expect(DonorModel.updateProfile(999, { bio: 'Teste' })).rejects.toThrow(
      'Perfil de doador não encontrado para este usuário.'
    );
  });
});
