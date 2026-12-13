// 全局错误边界：防止未知渲染异常导致整页白屏，提供返回大厅与刷新恢复按钮。
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useStore } from '../store';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  private handleBackToLobby = () => {
    useStore.setState({ screen: 'lobby', skillAsk: null });
    this.setState({ error: null });
  };

  private handleReload = () => {
    window.location.reload();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="screen error-boundary-screen">
        <div className="error-boundary-card">
          <h2>页面遇到了一点小意外</h2>
          <p className="error-boundary-msg">{error.message || '未知渲染错误'}</p>
          {error.stack && (
            <details className="error-boundary-stack">
              <summary>查看错误详情</summary>
              <pre>{error.stack}</pre>
            </details>
          )}
          <div className="error-boundary-actions">
            <button type="button" className="btn btn-primary" onClick={this.handleBackToLobby}>
              返回大厅
            </button>
            <button type="button" className="btn btn-ghost" onClick={this.handleReload}>
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
