import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { ArrowRight, KeyRound, Loader2, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { signInWithGoogle, signOutUser } from '../lib/firebase';
import {
  createWorkspace,
  joinWorkspaceByAllowlist,
  joinWorkspaceByInviteCode,
} from '../lib/workspaceService';
import type { Workspace } from '../types/studio';

interface AuthGateProps {
  user: User | null;
  authReady: boolean;
  workspace: Workspace | null;
  workspaceChecked: boolean;
  offline: boolean;
  onAccessGranted: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  user,
  authReady,
  workspace,
  workspaceChecked,
  offline,
  onAccessGranted,
}) => {
  const [inviteCode, setInviteCode] = useState('');
  const [wsTitle, setWsTitle] = useState('Heckmeck Studio');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleSignIn = async () => {
    setError('');
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in was cancelled.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError('');
    setBusy(true);
    try {
      await createWorkspace(user, wsTitle);
      onAccessGranted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleAllowlistJoin = async () => {
    if (!user || !workspace) return;
    setError('');
    setBusy(true);
    try {
      await joinWorkspaceByAllowlist(user, workspace.memberUids.length);
      onAccessGranted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleCodeJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !inviteCode.trim()) return;
    setError('');
    setBusy(true);
    try {
      const res = await joinWorkspaceByInviteCode(user, inviteCode);
      if (!res.ok) {
        setError(res.reason || 'Invalid invite code.');
      } else {
        onAccessGranted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim invite code.');
    } finally {
      setBusy(false);
    }
  };

  if (!authReady || (user && !workspaceChecked)) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F6F6F4] dark:bg-[#0D0F12]">
        <div className="inline-flex items-center gap-2 text-xs font-mono text-[#5B6370] dark:text-[#8E98A8] tracking-wide">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
          <span>Connecting to Heckmeck Studio…</span>
        </div>
      </div>
    );
  }

  const userEmail = (user?.email ?? '').toLowerCase();
  const isAllowlisted = Boolean(workspace && userEmail && workspace.allowedEmails.includes(userEmail));
  const isFull = Boolean(workspace && workspace.memberUids.length >= 3);

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-[#F6F6F4] dark:bg-[#0D0F12] px-6">
      <div className="studio-modal-in w-full max-w-[400px] border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] rounded-[14px] shadow-[0_18px_48px_rgba(0,0,0,0.14)] p-7">
        <div className="mb-6">
          <div className="flex items-center justify-between mb-2">
            <h1 className="text-lg font-semibold tracking-tight text-[#14171C] dark:text-[#ECEFF4]">
              Heckmeck Studio
            </h1>
            <Lock className="w-3.5 h-3.5 text-[#5B6370] dark:text-[#8E98A8]" />
          </div>
          <p className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
            Private software design room · 3-member university workspace
          </p>
        </div>

        {offline && (
          <div className="mb-4 p-3 rounded-md border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
            Firestore appears offline. Verify your connection and Firebase configuration.
          </div>
        )}

        {!user ? (
          <div className="space-y-4">
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleSignIn}
              className="studio-press group w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium rounded-md bg-[#14171C] text-white dark:bg-[#ECEFF4] dark:text-[#0D0F12] hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Signing in…</span>
                </>
              ) : (
                <>
                  <span>Continue with Google</span>
                  <ArrowRight className="w-4 h-4 studio-chevron-nudge" />
                </>
              )}
            </button>
          </div>
        ) : !workspace ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between text-xs text-[#5B6370] dark:text-[#8E98A8] pb-3 border-b border-[#DFE1DC] dark:border-[#252A34]">
              <span className="truncate">{user.email}</span>
              <button
                type="button"
                onClick={() => signOutUser()}
                className="inline-flex items-center gap-1 hover:text-[#14171C] dark:hover:text-[#ECEFF4] shrink-0 ml-2 cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                Sign out
              </button>
            </div>

            {/* Teammate join via invite code */}
            <form onSubmit={handleCodeJoin} className="space-y-2.5">
              <label className="block text-xs font-medium text-[#14171C] dark:text-[#ECEFF4]">
                Join with teammate invite code
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="HECK-XXXX-XXXX"
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={busy || !inviteCode.trim()}
                  className="px-3.5 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Join
                </button>
              </div>
            </form>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[#DFE1DC] dark:border-[#252A34]" />
              <span className="mx-3 text-[11px] text-[#5B6370] dark:text-[#8E98A8]">or first-time setup</span>
              <div className="flex-grow border-t border-[#DFE1DC] dark:border-[#252A34]" />
            </div>

            <form onSubmit={handleCreate} className="space-y-2.5">
              <label className="block text-xs font-medium text-[#14171C] dark:text-[#ECEFF4]">
                Initialize new team workspace
              </label>
              <input
                type="text"
                value={wsTitle}
                onChange={(e) => setWsTitle(e.target.value)}
                maxLength={100}
                className="w-full px-3 py-2 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full px-4 py-2 text-xs font-medium rounded-md border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#14171C] dark:text-[#ECEFF4] disabled:opacity-50 transition-colors cursor-pointer"
              >
                Create Private Workspace
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-[#5B6370] dark:text-[#8E98A8] pb-3 border-b border-[#DFE1DC] dark:border-[#252A34]">
              <span className="truncate">{user.email}</span>
              <button
                type="button"
                onClick={() => signOutUser()}
                className="inline-flex items-center gap-1 hover:text-[#14171C] dark:hover:text-[#ECEFF4] shrink-0 ml-2 cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                Sign out
              </button>
            </div>

            {isAllowlisted && !isFull ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Your email is invited to {workspace.title}.</span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAllowlistJoin}
                  className="studio-press w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Enter Workspace ({workspace.memberUids.length}/3 members)</span>
                </button>
              </div>
            ) : isFull ? (
              <div className="text-xs text-[#5B6370] dark:text-[#8E98A8] leading-relaxed">
                This private workspace already has all 3 team members assigned. Ask the workspace lead to review membership.
              </div>
            ) : (
              <form onSubmit={handleCodeJoin} className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>Enter the workspace invite code to join.</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    placeholder="HECK-XXXX-XXXX"
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={busy || !inviteCode.trim()}
                    className="studio-press inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                    Join
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {error && (
          <p className="mt-4 text-xs text-red-600 dark:text-red-400 leading-relaxed">{error}</p>
        )}
      </div>
    </div>
  );
};
