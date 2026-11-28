/* Converte a mensagem do ChatModel (snake_case) no payload do socket (camelCase).
   `reactions` e `replyTo` mantêm o formato do REST: reactions = [{ user_id, emoji }],
   replyTo = { id, sender_id, content, media_type, media_name, deleted }. */
export function montarPayload(m, extra = {}) {
    return {
        id: m.id,
        clientId: extra.clientId,
        conversationId: m.conversation_id,
        senderId: m.sender_id,
        receiverId: extra.receiverId,
        content: m.content,
        mediaUrl: m.media_url,
        mediaType: m.media_type,
        audioSeconds: m.audio_duration_seconds,
        mediaName: m.media_name,
        mediaSize: m.media_size,
        sharedPostId: m.shared_post_id,
        sharedProfileType: m.shared_profile_type,
        sharedProfileId: m.shared_profile_id,
        momentId: m.moment_id,
        moment: m.moment,
        replyToId: m.reply_to_id,
        replyTo: m.reply_to,
        forwarded: m.forwarded,
        edited: m.edited,
        deleted: m.deleted,
        pinned: m.pinned,
        reactions: m.reactions,
        isRead: m.is_read,
        isDelivered: m.delivered,
        createdAt: m.created_at,
    };
}
