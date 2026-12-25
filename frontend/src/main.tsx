import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/theme.css';

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            background: '#0b0d10',
            color: '#eef2f7',
            textAlign: 'center',
          }}
        >
          <div style={{ maxWidth: 420, display: 'grid', gap: 12 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>界面渲染遇到临时异常</div>
            <div style={{ fontSize: 12, color: '#9aa6b8', fontFamily: 'monospace' }}>
              {this.state.error.message}
            </div>
            <button
              type="button"
              className="btn btn-gold"
              onClick={() => window.location.reload()}
            >
              重新加载界面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>
);
