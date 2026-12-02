import { useCallback, useEffect, useRef, useState } from 'react';

import { setUnauthorizedHandler } from './api';
import Chat from './Chat';
import ListingList from './ListingList';
import Toasts from './Toasts';

function readUser() {
  if (!localStorage.getItem('token')) return null;
  try {
    return JSON.parse(localStorage.getItem('user'));
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState(readUser);
  const [chatView, setChatView] = useState(null);
  const [toasts, setToasts] = useState([]);
  const nextToastId = useRef(1);

  const closeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (text, type = 'error') => {
      const id = nextToastId.current++;
      setToasts((prev) => [...prev, { id, text, type }]);
      setTimeout(() => closeToast(id), 4000);
    },
    [closeToast]
  );

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
    setChatView(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
  }, [logout]);

  function handleLogin({ token, user }) {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
    setUser(user);
    notify(`Вы вошли как ${user.name}`, 'success');
  }

  return (
    <>
      <header className="header">
        <div>
          <h1>Доска объявлений</h1>
          <p>Данные загружаются с сервера</p>
        </div>
        {user && (
          <div className="user">
            <span>
              {user.name}
              {user.role === 'admin' && ' (администратор)'}
            </span>
            <button type="button" onClick={() => setChatView(chatView ? null : {})}>
              {chatView ? 'К объявлениям' : 'Сообщения'}
            </button>
            <button type="button" onClick={logout}>
              Выйти
            </button>
          </div>
        )}
      </header>
      <div hidden={Boolean(chatView)}>
        <ListingList
          user={user}
          onLogin={handleLogin}
          notify={notify}
          onChat={(listingId) => setChatView({ listingId })}
        />
      </div>
      {user && <Chat user={user} view={chatView} onListView={() => setChatView({})} onLogout={logout} />}
      <Toasts toasts={toasts} onClose={closeToast} />
    </>
  );
}
