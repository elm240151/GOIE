import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { applySkins } from './skins';
import './tokens.css';
import './styles.css';
import './editorial.css';
import './themes.css';
import './styles/fengyeci.css';
import './styles/muyunyao.css';
import './styles/yinlindu.css';
import './styles/dunhuang.css';

applySkins();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
