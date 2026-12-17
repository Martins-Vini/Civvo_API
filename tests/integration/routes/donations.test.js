import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const DonationModel = { criar: jest.fn(), minhas: jest.fn(), buscar: jest.fn() };
class DonationError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DonationError';
    this.status = status;
  }
}

jest.unstable_mockModule('../../../src/models/donationModel.js', () => ({
  default: DonationModel,
  DonationError,
}));

const { default: DonationController } = await import('../../../src/controllers/donationController.js');
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() });

describe('DonationController', () => {
  beforeEach(() => jest.clearAllMocks());

  test('retorna 201 em sucesso ao realizar doação', async () => {
    const payload = { donation: { id: 77, valor: 25 } };
    DonationModel.criar.mockResolvedValue(payload);
    const res = response();
    const body = { campaign_id: 5, amount: 25, cpf: '52998224725' };

    await DonationController.realizarDoacao({ user: { userId: 12 }, body }, res);
    expect(DonationModel.criar).toHaveBeenCalledWith(12, body);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(payload);
  });

  test('retorna status do DonationError quando modelo falha', async () => {
    DonationModel.criar.mockRejectedValue(new DonationError(400, 'Informe um valor de doação válido.'));
    const res = response();

    await DonationController.realizarDoacao({ user: { userId: 12 }, body: {} }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Informe um valor de doação válido.' });
  });
});
