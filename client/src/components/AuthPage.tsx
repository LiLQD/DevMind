import type { FormEventHandler } from "react";
import { demoAccount } from "../features/auth/demo-account";
import {
  oauthProviders,
  oauthProviderNames,
  type OAuthProvider,
} from "../features/auth/cookie-session";

type AuthPageProps = {
  isLogin: boolean;
  registrationStep?: "email" | "finish";
  verificationRequested: boolean;
  onSwitchMode: () => void;
  error: string;
  isPending: boolean;
  oauthEnabled: Record<OAuthProvider, boolean>;
  oauthPending: OAuthProvider | null;
  onOAuthSignIn: (provider: OAuthProvider) => void;
  onEdit: () => void;
  email: string;
  setEmail: (email: string) => void;
  password: string;
  setPassword: (password: string) => void;
  name: string;
  setName: (name: string) => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
};

export default function AuthPage({
  isLogin,
  registrationStep,
  verificationRequested,
  onSwitchMode,
  error,
  isPending,
  oauthEnabled,
  oauthPending,
  onOAuthSignIn,
  onEdit,
  email,
  setEmail,
  password,
  setPassword,
  name,
  setName,
  onSubmit,
}: AuthPageProps) {
  const emailStep = registrationStep === "email";
  const finishStep = registrationStep === "finish";
  const pendingLabel = emailStep
    ? "Sending verification email…"
    : isLogin
      ? "Signing in…"
      : "Creating account…";
  const submitLabel = emailStep
    ? verificationRequested
      ? "Resend verification email"
      : "Send verification email"
    : isLogin
      ? "Sign in"
      : "Create account";

  return (
    <div className="auth-page">
      <div className="auth-box">
        <div className="auth-brand">
          <h1>DevMind</h1>
          <p>Your second brain for developers</p>
        </div>
        {isLogin && (
          <section className="auth-demo" aria-labelledby="demo-heading">
            <h3 id="demo-heading">Try the demo</h3>
            <p className="auth-note">
              Explore DevMind with a shared demo account. Changes are visible to
              everyone, so use sample content only.
            </p>
            <dl>
              <div>
                <dt>Email</dt>
                <dd>{demoAccount.email}</dd>
              </div>
              <div>
                <dt>Password</dt>
                <dd>
                  <code>{demoAccount.password}</code>
                </dd>
              </div>
            </dl>
            <form onSubmit={onSubmit}>
              <button
                type="submit"
                name="intent"
                value="demo"
                formNoValidate
                className="secondary-btn"
                disabled={isPending}
              >
                Try demo account
              </button>
            </form>
          </section>
        )}
        <form onSubmit={onSubmit} onChange={onEdit} className="auth-form">
          <div>
            <h2>
              {isLogin
                ? "Sign in"
                : finishStep
                  ? "Finish creating your account"
                  : "Create account"}
            </h2>
            <p className="auth-note">
              {emailStep
                ? "Enter your email to receive a verification link."
                : finishStep
                  ? "Enter your name and choose a password."
                  : isLogin
                    ? "Access your personal technical knowledge."
                    : "Start building your developer knowledge base."}
            </p>
          </div>
          {!isLogin && !emailStep && (
            <label>
              <span>Name</span>
              <input
                type="text"
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                readOnly={isPending}
                required
              />
            </label>
          )}
          {!finishStep && (
            <label>
              <span>Email</span>
              <input
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                readOnly={isPending}
                required
              />
            </label>
          )}
          {!emailStep && (
            <label>
              <span>Password</span>
              <input
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                readOnly={isPending}
                required
              />
            </label>
          )}
          <div className="auth-submit">
            <div className="auth-error" role="alert">
              {error}
            </div>
            <button type="submit" className="primary-btn" disabled={isPending}>
              {isPending ? pendingLabel : submitLabel}
            </button>
            {emailStep && verificationRequested && !isPending ? (
              <p className="auth-note" role="status">
                If this address can be registered, check your inbox for a
                verification link.
              </p>
            ) : (
              <span className="auth-status" role="status">
                {isPending ? pendingLabel : ""}
              </span>
            )}
          </div>
          <button
            type="button"
            className="text-btn auth-switch"
            onClick={onSwitchMode}
            disabled={isPending}
          >
            {isLogin ? "Create an account" : "Back to sign in"}
          </button>
        </form>
        {oauthProviders
          .filter((provider) => !finishStep && oauthEnabled[provider])
          .map((provider) => {
            const name = oauthProviderNames[provider];
            const pending = oauthPending === provider;
            return (
              <button
                key={provider}
                type="button"
                className="oauth-sign-in-button"
                disabled={isPending}
                aria-busy={pending}
                onClick={() => onOAuthSignIn(provider)}
              >
                {provider === "google" && (
                  <img
                    src="/google-sign-in-logo.png"
                    alt=""
                    width="18"
                    height="18"
                  />
                )}
                {provider === "github" && (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.65 7.65 0 0 1 8 3.86c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
                  </svg>
                )}
                {pending ? `Opening ${name}…` : `Continue with ${name}`}
              </button>
            );
          })}
      </div>
    </div>
  );
}
