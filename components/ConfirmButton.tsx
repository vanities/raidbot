"use client";
// A submit button that asks first.
export default function ConfirmButton({ ask, children, ...rest }: { ask: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...rest} onClick={(e) => { if (!window.confirm(ask)) e.preventDefault(); }}>{children}</button>;
}
