import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const pool = { query: jest.fn() };
const gateway = {
  criarCobranca: jest.fn(),
  nomeProvedor: jest.fn(() => 'mock'),
  ehMock: jest.fn(() => true),
  referenciaDaDoacao: jest.fn((id) => `civvo-doacao-${id}`),
};

jest.unstable_mockModule('../../../src/config/conexao.js', () => ({ pool }));
jest.unstable_mockModule('../../../src/services/paymentGatewayService.js', () => gateway);

const { default: DonationModel, DonationError } = await import('../../../src/models/donationModel.js');

describe('DonationModel.criar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('cria doação PIX válida e retorna comprovante com QR/código', async () => {
    const expira = new Date('2030-01-01T12:00:00Z');
    pool.query
      .mockResolvedValueOnce([[{ user_type: 'DOADOR', email: 'd@teste.com', nome: 'Ana', sobrenome: 'Silva' }]])
      .mockResolvedValueOnce([[{ status: 'ATIVA', data_limite: '2030-12-31', ong_id: 9 }]])
      .mockResolvedValueOnce([{ insertId: 42 }])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([[{
        id: 42,
        donor_id: 7,
        status: 'PENDENTE',
        amount: 150,
        metodo_pagamento: 'PIX',
        cpf_doador: '52998224725',
        mensagem: 'Força!',
        created_at: new Date(),
        paid_at: null,
        expires_at: expira,
        pix_copia_e_cola: '000201pix',
        pix_qr_base64: 'base64qr',
        checkout_url: null,
        ong_id: 9,
        campaign_id: 5,
        gateway_payment_id: 'pay-42',
        ong_nome: 'ONG Amiga',
        post_id: 10,
        projeto: 'Campanha Inverno',
      }]]);

    gateway.criarCobranca.mockResolvedValueOnce({
      paymentId: 'pay-42',
      pix: { copia_e_cola: '000201pix', qr_code_base64: 'base64qr', expires_at: expira },
      checkoutUrl: null,
    });

    const res = await DonationModel.criar(7, {
      campaign_id: 5,
      amount: 150,
      metodo: 'PIX',
      cpf: '52998224725',
      mensagem: 'Força!',
    });

    expect(res.donation.id).toBe(42);
    expect(res.donation.valor).toBe(150);
    expect(res.pix.copia_e_cola).toBe('000201pix');
    expect(gateway.criarCobranca).toHaveBeenCalledTimes(1);
  });

  test.each([0, -1, 50000.01])('recusa valor inválido %s', async (amount) => {
    await expect(
      DonationModel.criar(7, { campaign_id: 5, amount, cpf: '52998224725' })
    ).rejects.toThrow(DonationError);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('limpa doação pendente quando gateway falha', async () => {
    pool.query
      .mockResolvedValueOnce([[{ user_type: 'DOADOR', email: 'd@teste.com', nome: 'Ana', sobrenome: 'Silva' }]])
      .mockResolvedValueOnce([[{ id: 9 }]])
      .mockResolvedValueOnce([{ insertId: 55 }])
      .mockResolvedValueOnce([{}]);

    gateway.criarCobranca.mockRejectedValueOnce(new Error('gateway timeout'));

    await expect(
      DonationModel.criar(7, { ong_id: 9, amount: 20, cpf: '52998224725' })
    ).rejects.toThrow('Não foi possível gerar o pagamento agora.');

    expect(pool.query).toHaveBeenLastCalledWith(
      `DELETE FROM DONATIONS WHERE id = ? AND status = 'PENDENTE'`,
      [55]
    );
  });
});
