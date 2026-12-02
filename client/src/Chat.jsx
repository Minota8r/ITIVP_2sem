import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

import { API_URL, errorMessage, fetchConversations, fetchMessages, openConversation } from './api';

function requestSocket(socket, event, data) {
  return new Promise((resolve, reject) => {
    socket.timeout(6000).emit(event, data, (error, response) => {
      if (error) {
        reject(new Error('Сервер не подтвердил запрос. Попробуйте ещё раз'));
      } else if (response?.ok) {
        resolve(response);
      } else {
        reject(Object.assign(new Error(response?.error ?? 'Ошибка чата'), { status: response?.status }));
      }
    });
  });
}

function mergeMessages(current, added) {
  const byId = new Map(current.map((message) => [message.id, message]));
  added.forEach((message) => byId.set(message.id, message));
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function ChatThread({ conversation, userId, connection, onRefresh }) {
  const { id, listingAvailable, listingTitle, peer } = conversation;
  const { socket, id: connectionId } = connection;
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState(null);
  const [joined, setJoined] = useState(null);
  const [presence, setPresence] = useState(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const outgoing = useRef(null);
  const end = useRef(null);
  const historyKey = (connectionId ?? 'offline') + ':' + attempt;
  const ready = socket && connectionId && joined === historyKey;
  const canSend = Boolean(ready && listingAvailable && !sending && draft.trim());

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let presenceReceived = false;

    function onMessage(message) {
      if (message.conversationId === id) setMessages((current) => mergeMessages(current, [message]));
    }

    function onPresence(event) {
      if (event.conversationId === id && event.userId === peer.id) {
        presenceReceived = true;
        setPresence({ key: historyKey, online: event.online, changed: true });
      }
    }

    async function load() {
      try {
        if (socket) {
          const result = await requestSocket(socket, 'chat:join', { conversationId: id });
          if (!active) return;
          if (!presenceReceived) {
            setPresence({ key: historyKey, online: result.onlineUserIds.includes(peer.id), changed: false });
          }
          setJoined(historyKey);
        }
        const saved = await fetchMessages(id, controller.signal);
        if (!active) return;
        setMessages((current) => mergeMessages(current, saved));
        setHistory({ key: historyKey });
      } catch (error) {
        if (active) setHistory({ key: historyKey, error: error.response ? errorMessage(error) : error.message });
      }
    }

    socket?.on('chat:message', onMessage);
    socket?.on('chat:presence', onPresence);
    void load();

    return () => {
      active = false;
      controller.abort();
      socket?.off('chat:message', onMessage);
      socket?.off('chat:presence', onPresence);
      if (socket?.connected && socket.id === connectionId) {
        socket.timeout(4000).emit('chat:leave', { conversationId: id }, () => {});
      }
    };
  }, [socket, connectionId, historyKey, id, peer.id]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  async function submit(event) {
    event.preventDefault();
    if (!canSend || !socket.connected) return;

    const text = draft.trim();
    if (outgoing.current?.text !== text) {
      outgoing.current = { text, clientMessageId: crypto.randomUUID() };
    }
    const request = outgoing.current;
    setSending(true);
    setSendError('');
    try {
      const { message } = await requestSocket(socket, 'chat:send', { conversationId: id, ...request });
      setMessages((current) => mergeMessages(current, [message]));
      setDraft((current) => current.trim() === text ? '' : current);
      outgoing.current = null;
    } catch (error) {
      setSendError(error.message);
      if (error.status === 409) onRefresh();
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card chat-thread" aria-label="Переписка">
      <header className="chat-thread-head">
        <h2>{listingTitle}</h2>
        <p>{peer.name}</p>
        {ready && presence?.key === historyKey && (
          <p className={presence.online ? 'chat-online' : 'muted'} role="status">
            {presence.online && (presence.changed ? 'Собеседник подключился к чату' : 'Собеседник в чате')}
            {!presence.online && (presence.changed ? 'Собеседник отключился от чата' : 'Собеседник вне чата')}
          </p>
        )}
      </header>
      <div className="chat-history" role="log" aria-label="История сообщений" tabIndex={0}>
        {history?.key !== historyKey && <p className="muted">Загрузка истории…</p>}
        {history?.key === historyKey && history.error && (
          <div className="state-error">
            <p>Не удалось загрузить историю: {history.error}</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)}>Повторить</button>
          </div>
        )}
        {history?.key === historyKey && !history.error && messages.length === 0 && (
          <p className="muted">В диалоге пока нет сообщений</p>
        )}
        {messages.map((message) => (
          <div key={message.id} className={'chat-message' + (message.senderId === userId ? ' chat-message-own' : '')}>
            <p>{message.text}</p>
            <time dateTime={message.createdAt}>
              {new Date(message.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
            </time>
          </div>
        ))}
        <div ref={end} />
      </div>
      {listingAvailable ? (
        <form className="chat-compose" onSubmit={submit}>
          <label htmlFor="chat-text">Сообщение</label>
          <div>
            <textarea
              id="chat-text"
              rows={2}
              maxLength={2000}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setSendError('');
              }}
            />
            <button type="submit" className="primary" disabled={!canSend}>
              {sending ? 'Отправка…' : sendError ? 'Повторить отправку' : 'Отправить'}
            </button>
          </div>
          {sendError && <p className="state-error" role="alert">{sendError}</p>}
        </form>
      ) : <p className="muted">Объявление удалено. История доступна для чтения.</p>}
    </section>
  );
}

export default function Chat({ user, view, onListView, onLogout }) {
  const [connection, setConnection] = useState({ status: 'Подключение…' });
  const [conversations, setConversations] = useState([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [selected, setSelected] = useState(null);
  const [listError, setListError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [opened, setOpened] = useState(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const visible = Boolean(view);
  const listingId = view?.listingId;
  const openKey = listingId ? view : null;
  const opening = openKey && (opened?.key !== openKey || opened?.attempt !== openAttempt);
  const openError = openKey === opened?.key && opened?.attempt === openAttempt ? opened.error : '';

  const refreshList = useCallback(() => setRefresh((value) => value + 1), []);

  useEffect(() => {
    const socket = io(API_URL, { autoConnect: false, auth: { token: localStorage.getItem('token') } });

    socket.on('connect', () => setConnection({ socket, id: socket.id, status: 'Чат подключён' }));
    socket.on('disconnect', () => setConnection({ status: 'Связь с чатом потеряна' }));
    socket.on('connect_error', (error) => {
      if (error.data?.status === 401) onLogout();
      else setConnection({ status: 'Нет связи с чатом' });
    });
    socket.on('chat:auth-expired', onLogout);
    socket.on('chat:changed', refreshList);
    socket.connect();

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [onLogout, refreshList]);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    fetchConversations(controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setConversations(items);
        setListLoaded(true);
        setListError('');
      })
      .catch((error) => {
        if (!controller.signal.aborted) setListError(errorMessage(error));
      });
    return () => controller.abort();
  }, [visible, refresh, connection.id]);

  useEffect(() => {
    if (!openKey) return;
    const controller = new AbortController();
    openConversation(listingId, controller.signal)
      .then((conversation) => {
        if (controller.signal.aborted) return;
        setSelected(conversation);
        setOpened({ key: openKey, attempt: openAttempt });
        refreshList();
      })
      .catch((error) => {
        if (!controller.signal.aborted) setOpened({ key: openKey, attempt: openAttempt, error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [openKey, openAttempt, listingId, refreshList]);

  if (!visible) return null;

  const conversation = conversations.find((item) => item.id === selected?.id) ?? selected;
  return (
    <main className="layout chat-layout">
      <aside className="card chat-list" aria-label="Диалоги">
        <h2>Сообщения</h2>
        <p className={connection.id ? 'chat-online' : 'muted'} role="status">{connection.status}</p>
        {listError && (
          <div className="state-error">
            <p>Не удалось загрузить диалоги: {listError}</p>
            <button type="button" onClick={refreshList}>Повторить</button>
          </div>
        )}
        {!listError && !listLoaded && <p className="muted">Загрузка диалогов…</p>}
        {!listError && listLoaded && conversations.length === 0 && <p className="muted">Диалогов пока нет</p>}
        <ul>
          {conversations.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={item.id === conversation?.id && !opening}
                disabled={Boolean(opening)}
                onClick={() => {
                  setSelected(item);
                  onListView();
                }}
              >
                <strong>{item.listingTitle}</strong>
                <span>{item.peer.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      {opening && <p className="card">Открытие диалога…</p>}
      {!opening && openError && (
        <div className="card state-error">
          <p>Не удалось открыть диалог: {openError}</p>
          <button type="button" onClick={() => setOpenAttempt((value) => value + 1)}>Повторить</button>
        </div>
      )}
      {!opening && !openError && (
        conversation
          ? <ChatThread key={conversation.id} conversation={conversation} userId={user.id} connection={connection} onRefresh={refreshList} />
          : <p className="card muted">Выберите диалог</p>
      )}
    </main>
  );
}
