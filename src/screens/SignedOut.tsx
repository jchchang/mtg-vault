import type { ReactNode } from 'react';
import { navigate } from '../lib/router';

export function SignedOut(props: { title: string; icon: ReactNode; text: string }) {
  return (
    <div className="screen">
      <div className="large-title" style={{ marginTop: 'calc(var(--safe-top) + 6px)' }}>{props.title}</div>
      <div className="empty">
        {props.icon}
        <h3>Sign in to sync across devices</h3>
        <p>{props.text}</p>
        <button className="btn primary" onClick={() => navigate('login')}>Sign in or create account</button>
      </div>
    </div>
  );
}
