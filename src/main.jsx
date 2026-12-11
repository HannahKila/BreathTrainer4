import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import RemotePage from './RemotePage.jsx'

// 地址加 #remote:手机遥控页
const isRemote = window.location.hash === '#remote'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isRemote ? <RemotePage /> : <App />}
  </StrictMode>,
)
