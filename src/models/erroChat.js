/* Erro com status HTTP e mensagem pronta para o usuário (o socket e as rotas devolvem só a mensagem). */
export class ErroChat extends Error {
    constructor(status, message) {
        super(message);
        this.name = 'ErroChat';
        this.status = status;
    }
}
