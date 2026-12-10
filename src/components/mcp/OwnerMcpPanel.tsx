import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Copy,
  History,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  VisualChangesetPreview,
  type ChangesetPreviewData,
} from './VisualChangesetPreview';
import { useStudioFeedback } from '../ui/StudioFeedback';
import { StudioTooltip } from '../ui/StudioTooltip';

interface GrantSummary {
  id: string;
  label: string;
  kind: 'oauth' | 'pat';
  scopes: string[];
  clientName?: string;
  revoked: boolean;
  createdAt?: string;
  revokedAt?: string;
}

interface ProposalSummary {
  id: string;
  title: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'applied' | 'stale';
  changesetHash: string;
  approvedHash: string | null;
  errorMessage: string | null;
  createdAt: string | null;
  approvedAt: string | null;
  appliedAt: string | null;
}

interface AuditSummary {
  id: string;
  source: 'mcp' | 'human';
  changesetId: string;
  changesetHash: string;
  title: string;
  result: 'applied' | 'partial_rollback' | 'rolled_back' | 'failed';
  affectedCount: number;
  rollbackSummary: string | null;
  createdAt: string | null;
  rolledBackAt: string | null;
}

interface AdminStatusResponse {
  ownerUid: string;
  ownerEmail: string;
  mcpEndpointUrl: string;
  oauthDiscoveryUrl: string;
  persistentKeyConfigured: boolean;
  grants: GrantSummary[];
  proposals: ProposalSummary[];
  auditLogs: AuditSummary[];
}

interface RollbackCheckResponse {
  auditId: string;
  title: string;
  result: string;
  conflictCount: number;
  safeCount: number;
  items: Array<{
    docPath: string;
    entityId: string;
    label: string;
    action: 'create' | 'update';
    appliedNewRev: number;
    liveRev: number | null;
    hasConcurrentHumanEdit: boolean;
    reason?: string;
  }>;
}

interface OwnerMcpPanelProps {
  open: boolean;
  user: User;
  onClose: () => void;
}

type ClientTab = 'claude-code' | 'codex' | 'cursor' | 'gemini-cli' | 'chatgpt';

export const OwnerMcpPanel: React.FC<OwnerMcpPanelProps> = ({ open, user, onClose }) => {
  const { toast, confirm } = useStudioFeedback();
  const [tab, setTab] = useState<'connect' | 'proposals' | 'audit'>('connect');
  const [clientTab, setClientTab] = useState<ClientTab>('claude-code');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusData, setStatusData] = useState<AdminStatusResponse | null>(null);

  // PAT creation state
  const [patLabel, setPatLabel] = useState('Local CLI Token');
  const [patAllowPropose, setPatAllowPropose] = useState(false);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Proposal review state
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<ChangesetPreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Rollback inspection state
  const [rollbackCheck, setRollbackCheck] = useState<RollbackCheckResponse | null>(null);

  const authFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const idToken = await user.getIdToken(true);
      let payload: Record<string, unknown> = {};
      if (typeof init?.body === 'string' && init.body.trim()) {
        try {
          payload = JSON.parse(init.body) as Record<string, unknown>;
        } catch {
          payload = {};
        }
      }
      const res = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...payload,
          firebaseIdToken: idToken,
        }),
      });
      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        const plainHint = rawText
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160);
        const msg =
          typeof data.error === 'string' && data.error.trim()
            ? data.error
            : plainHint
            ? `Request failed (${res.status}): ${plainHint}`
            : `Request failed (${res.status})`;
        throw new Error(msg);
      }
      return data as unknown;
    },
    [user]
  );

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = (await authFetch('/api/mcp-admin/status')) as AdminStatusResponse;
      setStatusData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load MCP console.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (open) {
      loadStatus();
    }
  }, [open, loadStatus]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(key);
    toast({ message: 'Copied to clipboard', tone: 'success', durationMs: 2000 });
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
  };

  const handleMintPat = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setError(null);
    setMintedToken(null);
    try {
      const firebaseRefreshToken = user.refreshToken;
      if (!firebaseRefreshToken) {
        throw new Error('Could not read Firebase refresh token. Sign out and sign back in.');
      }
      const scopes = patAllowPropose ? ['mcp:read', 'mcp:propose'] : ['mcp:read'];
      const res = (await authFetch('/api/mcp-admin/grants', {
        method: 'POST',
        body: JSON.stringify({
          label: patLabel.trim() || 'CLI Token',
          scopes,
          firebaseRefreshToken,
        }),
      })) as { grantId: string; token: string };
      setMintedToken(res.token);
      toast({
        message: 'Personal Access Token minted',
        description: 'Copy it now — it will not be displayed again.',
        tone: 'success',
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeGrant = async (grant: GrantSummary) => {
    const accepted = await confirm({
      title: 'Revoke MCP access grant?',
      description: `"${grant.label}" will immediately lose access to the Heckmeck Studio MCP endpoint.`,
      confirmLabel: 'Revoke Grant',
      destructive: true,
    });
    if (!accepted) return;
    setActionBusy(true);
    setError(null);
    try {
      await authFetch(`/api/mcp-admin/grants/${encodeURIComponent(grant.id)}/revoke`, {
        method: 'POST',
      });
      toast({ message: `Revoked "${grant.label}"`, tone: 'neutral' });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke grant.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSelectProposal = async (proposalId: string) => {
    setSelectedProposalId(proposalId);
    setPreviewLoading(true);
    setPreviewData(null);
    setActionNotice(null);
    setError(null);
    try {
      const data = (await authFetch(
        `/api/mcp-admin/proposals/${encodeURIComponent(proposalId)}/preview`
      )) as ChangesetPreviewData;
      setPreviewData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleApproveProposal = async (andApply: boolean) => {
    if (!previewData) return;
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      await authFetch(
        `/api/mcp-admin/proposals/${encodeURIComponent(previewData.proposalId)}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ changesetHash: previewData.changesetHash }),
        }
      );
      if (andApply) {
        const applied = (await authFetch(
          `/api/mcp-admin/proposals/${encodeURIComponent(previewData.proposalId)}/apply`,
          { method: 'POST' }
        )) as { appliedCount: number; auditId: string };
        setActionNotice(`Approved and applied ${applied.appliedCount} change(s) atomically (Audit ${applied.auditId}).`);
        toast({ message: `Applied ${applied.appliedCount} change(s)`, tone: 'success' });
      } else {
        setActionNotice('Changeset approved and bound to SHA-256 hash. AI client may now call apply_changes.');
        toast({ message: 'Changeset approved', tone: 'success' });
      }
      await loadStatus();
      await handleSelectProposal(previewData.proposalId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleApplyApproved = async () => {
    if (!previewData) return;
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      const applied = (await authFetch(
        `/api/mcp-admin/proposals/${encodeURIComponent(previewData.proposalId)}/apply`,
        { method: 'POST' }
      )) as { appliedCount: number; auditId: string };
      setActionNotice(`Applied ${applied.appliedCount} change(s) atomically (Audit ${applied.auditId}).`);
      toast({ message: `Applied ${applied.appliedCount} change(s)`, tone: 'success' });
      await loadStatus();
      await handleSelectProposal(previewData.proposalId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Apply failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectProposal = async () => {
    if (!previewData) return;
    setActionBusy(true);
    setError(null);
    try {
      await authFetch(
        `/api/mcp-admin/proposals/${encodeURIComponent(previewData.proposalId)}/reject`,
        { method: 'POST' }
      );
      setActionNotice('Proposal rejected.');
      toast({ message: 'Proposal rejected', tone: 'neutral' });
      await loadStatus();
      await handleSelectProposal(previewData.proposalId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reject failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleInspectRollback = async (auditId: string) => {
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      const data = (await authFetch(
        `/api/mcp-admin/audit/${encodeURIComponent(auditId)}/rollback-check`
      )) as RollbackCheckResponse;
      setRollbackCheck(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect rollback conflicts.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleExecuteRollback = async (auditId: string, allowPartial: boolean) => {
    setActionBusy(true);
    setError(null);
    try {
      const res = (await authFetch(
        `/api/mcp-admin/audit/${encodeURIComponent(auditId)}/rollback`,
        {
          method: 'POST',
          body: JSON.stringify({ allowPartial }),
        }
      )) as { rolledBackCount: number; result: string };
      setActionNotice(`Rollback complete (${res.result}): restored ${res.rolledBackCount} entity(ies).`);
      toast({ message: `Restored ${res.rolledBackCount} entity(ies)`, tone: 'success' });
      setRollbackCheck(null);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!open) return null;

  const mcpUrl = statusData?.mcpEndpointUrl || `${window.location.origin}/api/mcp`;
  const pendingCount = (statusData?.proposals || []).filter((p) => p.status === 'pending').length;

  const clientSnippets: Record<ClientTab, { title: string; authNote: string; snippet: string }> = {
    'claude-code': {
      title: 'Claude Code',
      authNote: 'Supports remote Streamable HTTP with OAuth 2.1 login OR static Bearer header.',
      snippet: `# Option 1: OAuth 2.1 (Recommended)\nclaude mcp add --transport http heckmeck "${mcpUrl}"\nclaude mcp login heckmeck\n\n# Option 2: Scoped Personal Access Token\nclaude mcp add --transport http heckmeck "${mcpUrl}" \\\n  --header "Authorization: Bearer $HECKMECK_MCP_TOKEN"`,
    },
    codex: {
      title: 'Codex CLI',
      authNote: 'Supports OAuth 2.1 (codex mcp login) and --bearer-token-env-var.',
      snippet: `# Option 1: OAuth 2.1\ncodex mcp add heckmeck --url "${mcpUrl}"\ncodex mcp login heckmeck\n\n# Option 2: Env-backed Personal Access Token\nexport HECKMECK_MCP_TOKEN="<paste-token-here>"\ncodex mcp add heckmeck --url "${mcpUrl}" --bearer-token-env-var HECKMECK_MCP_TOKEN`,
    },
    cursor: {
      title: 'Cursor',
      authNote: 'Add to .cursor/mcp.json (supports OAuth Connect UI or Bearer header).',
      snippet: JSON.stringify(
        {
          mcpServers: {
            heckmeck: {
              url: mcpUrl,
              headers: {
                Authorization: 'Bearer ${env:HECKMECK_MCP_TOKEN}',
              },
            },
          },
        },
        null,
        2
      ),
    },
    'gemini-cli': {
      title: 'Gemini CLI',
      authNote: 'Add to ~/.gemini/settings.json (supports /mcp auth OAuth 2.1 or Bearer header).',
      snippet: JSON.stringify(
        {
          mcpServers: {
            heckmeck: {
              httpUrl: mcpUrl,
              headers: {
                Authorization: 'Bearer $HECKMECK_MCP_TOKEN',
              },
            },
          },
        },
        null,
        2
      ),
    },
    chatgpt: {
      title: 'ChatGPT Custom MCP',
      authNote:
        'Uses OAuth 2.1 (RFC 9728 + RFC 8414 + DCR/CIMD + PKCE). Requires your published HTTPS Cloud Run URL and a ChatGPT plan that supports custom MCP connectors.',
      snippet: `MCP Server URL:\n${mcpUrl}\n\nAuthentication:\nOAuth 2.1 (auto-discovered via ${statusData?.oauthDiscoveryUrl || `${window.location.origin}/.well-known/oauth-protected-resource`})`,
    },
  };

  return (
    <div
      onClick={onClose}
      className="studio-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[3px] p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Owner MCP Console"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal-in w-full max-w-6xl h-[90vh] flex flex-col rounded-[16px] border border-[#DFE1DC] dark:border-[#262C36] bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold truncate">Owner MCP Console</h2>
            <span className="hidden sm:inline text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
              · Restricted to {statusData?.ownerEmail || user.email}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadStatus}
              disabled={loading}
              className="studio-press inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <StudioTooltip label="Close" shortcut="Esc" side="bottom">
              <button
                type="button"
                aria-label="Close MCP console"
                onClick={onClose}
                className="studio-press rounded p-1 text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </StudioTooltip>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-5 py-2 border-b border-[#DFE1DC] dark:border-[#222730] bg-[#FAFBF9] dark:bg-[#101318] text-xs">
          <button
            type="button"
            onClick={() => setTab('connect')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium cursor-pointer ${
              tab === 'connect'
                ? 'bg-blue-600 text-white'
                : 'text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Connect &amp; Grants
          </button>
          <button
            type="button"
            onClick={() => setTab('proposals')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium cursor-pointer ${
              tab === 'proposals'
                ? 'bg-blue-600 text-white'
                : 'text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Pending Proposals {pendingCount > 0 ? `(${pendingCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium cursor-pointer ${
              tab === 'audit'
                ? 'bg-blue-600 text-white'
                : 'text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Audit &amp; Rollback
          </button>
        </div>

        {/* Feedback Banners */}
        {(error || actionNotice) && (
          <div className="px-5 pt-3 space-y-2">
            {error && (
              <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
                <span className="min-w-0 break-words">{error}</span>
                <button
                  type="button"
                  onClick={loadStatus}
                  disabled={loading}
                  className="studio-press shrink-0 inline-flex items-center gap-1 font-medium underline cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                  Retry
                </button>
              </div>
            )}
            {actionNotice && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                {actionNotice}
              </div>
            )}
          </div>
        )}

        {/* Main Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {tab === 'connect' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left: Connection & Client Snippets */}
              <div className="lg:col-span-7 space-y-4">
                {statusData && !statusData.persistentKeyConfigured && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Set MCP_MASTER_KEY for Cold-Start Persistence</p>
                      <p className="text-[11px] mt-0.5">
                        Add a 32+ character secret named <code className="font-mono">MCP_MASTER_KEY</code> in AI Studio Secrets so issued OAuth grants and Personal Access Tokens survive Cloud Run restarts.
                      </p>
                    </div>
                  </div>
                )}

                {/^https?:\/\/ais-(dev|pre)-/i.test(mcpUrl) && (
                  <div className="rounded-md border border-amber-500/50 bg-amber-500/12 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <div>
                      <p className="font-semibold">Private Preview URL — Publish to Cloud Run First</p>
                      <p className="text-[11px] mt-0.5 leading-relaxed">
                        This <code className="font-mono">ais-dev-</code> / <code className="font-mono">ais-pre-</code> URL sits behind Google AI Studio&apos;s cookie login gateway, which redirects external CLIs (Claude Code, Codex, Cursor) to an HTML page (<code className="font-mono">JSON Parse error: Unrecognized token &apos;&lt;&apos;</code>). Publish the app to Cloud Run and use your published <code className="font-mono">https://&lt;your-app&gt;.run.app/api/mcp</code> URL instead.
                      </p>
                    </div>
                  </div>
                )}

                <div className="rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold">Remote MCP Endpoint</h3>
                    <span className="text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
                      UID: {statusData?.ownerUid || user.uid}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 rounded bg-[#FAFBF9] dark:bg-[#0D0F12] border border-[#DFE1DC] dark:border-[#222730] px-2.5 py-1.5 text-xs font-mono truncate">
                      {mcpUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText('url', mcpUrl)}
                      className="rounded border border-[#D4D7D0] dark:border-[#2A303B] px-2.5 py-1.5 text-xs hover:border-blue-500/60 cursor-pointer inline-flex items-center gap-1"
                    >
                      {copiedId === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      Copy
                    </button>
                  </div>
                  <p className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                    External CLI/cloud clients should connect to your published HTTPS Cloud Run URL (not the cookie-gated AI Studio dev preview URL). Works independently of whether Heckmeck Studio is open in your browser.
                  </p>
                </div>

                {/* Client Config Snippets */}
                <div className="rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(clientSnippets) as ClientTab[]).map((cKey) => (
                      <button
                        key={cKey}
                        type="button"
                        onClick={() => setClientTab(cKey)}
                        className={`rounded px-2.5 py-1 text-xs cursor-pointer ${
                          clientTab === cKey
                            ? 'bg-blue-600 text-white font-medium'
                            : 'border border-[#DFE1DC] dark:border-[#252A34] text-[#5B6370] dark:text-[#8E98A8]'
                        }`}
                      >
                        {clientSnippets[cKey].title}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                    {clientSnippets[clientTab].authNote}
                  </p>
                  <div className="relative">
                    <pre className="rounded bg-[#FAFBF9] dark:bg-[#0B0D10] border border-[#DFE1DC] dark:border-[#222730] p-3 text-[11px] font-mono overflow-x-auto">
                      {clientSnippets[clientTab].snippet}
                    </pre>
                    <button
                      type="button"
                      onClick={() => copyText(clientTab, clientSnippets[clientTab].snippet)}
                      className="absolute top-2 right-2 rounded border border-[#D4D7D0] dark:border-[#2A303B] bg-white dark:bg-[#13161B] px-2 py-1 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === clientTab ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      Copy
                    </button>
                  </div>
                </div>
              </div>

              {/* Right: Scoped Personal Access Tokens & Active Grants */}
              <div className="lg:col-span-5 space-y-4">
                <form
                  onSubmit={handleMintPat}
                  className="rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 space-y-3"
                >
                  <h3 className="text-xs font-semibold">Generate Scoped Personal Access Token</h3>
                  <input
                    type="text"
                    value={patLabel}
                    onChange={(e) => setPatLabel(e.target.value)}
                    placeholder="Token label (e.g. Codex CLI Laptop)"
                    className="w-full rounded border border-[#D4D7D0] dark:border-[#2A303B] bg-[#FAFBF9] dark:bg-[#0D0F12] px-2.5 py-1.5 text-xs"
                  />
                  <label className="flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={patAllowPropose}
                      onChange={(e) => setPatAllowPropose(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Allow staged write proposals (<code className="font-mono text-[11px]">mcp:propose</code>)
                      <span className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                        AI still requires your explicit click in Pending Proposals before any workspace change is applied.
                      </span>
                    </span>
                  </label>
                  <button
                    type="submit"
                    disabled={actionBusy}
                    className="w-full rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                  >
                    Mint Token
                  </button>

                  {mintedToken && (
                    <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-1.5">
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Copy token now — it is never stored in Firestore and cannot be shown again.
                      </p>
                      <div className="flex items-center gap-1.5">
                        <code className="flex-1 text-[10px] font-mono break-all bg-white/80 dark:bg-[#0D0F12] p-1.5 rounded">
                          {mintedToken}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText('minted', mintedToken)}
                          className="shrink-0 rounded border border-emerald-500/40 px-2 py-1 text-[11px] cursor-pointer"
                        >
                          {copiedId === 'minted' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  )}
                </form>

                {/* Active & Revoked Grants */}
                <div className="rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold">
                    Issued Grants ({statusData?.grants.length || 0})
                  </h3>
                  {(statusData?.grants || []).length === 0 ? (
                    <p className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
                      No MCP grants issued yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#ECEEE9] dark:divide-[#1E232C] max-h-60 overflow-y-auto">
                      {(statusData?.grants || []).map((g) => (
                        <li key={g.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium truncate">
                              {g.label}
                              {g.revoked && (
                                <span className="ml-1.5 text-[10px] font-mono text-red-500">
                                  REVOKED
                                </span>
                              )}
                            </p>
                            <p className="text-[10px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
                              {g.kind.toUpperCase()} · {g.scopes.join(', ')}
                            </p>
                          </div>
                          {!g.revoked && (
                            <button
                              type="button"
                              onClick={() => handleRevokeGrant(g)}
                              disabled={actionBusy}
                              className="studio-press shrink-0 inline-flex items-center gap-1 rounded border border-red-500/40 px-2 py-1 text-[11px] text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Revoke
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'proposals' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Proposals List */}
              <div className="lg:col-span-4 rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-3 space-y-2">
                <h3 className="text-xs font-semibold px-1">Staged Changesets</h3>
                {(statusData?.proposals || []).length === 0 ? (
                  <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] px-1 py-4">
                    No AI changeset proposals yet. When an AI calls <code className="font-mono">propose_changes</code>, it will appear here for your visual review.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {(statusData?.proposals || []).map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectProposal(p.id)}
                          className={`w-full text-left rounded-md px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                            selectedProposalId === p.id
                              ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300'
                              : 'hover:bg-[#F3F4F1] dark:hover:bg-[#191D24]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium truncate">{p.title}</span>
                            <span className="text-[10px] font-mono uppercase shrink-0">
                              {p.status}
                            </span>
                          </div>
                          <p className="text-[10px] font-mono text-[#5B6370] dark:text-[#8E98A8] mt-0.5 truncate">
                            {p.changesetHash.slice(0, 12)}…
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Visual Preview & Explicit Human Approval Controls */}
              <div className="lg:col-span-8 rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 space-y-4">
                {previewLoading ? (
                  <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] py-8 text-center">
                    Building visual before/after preview and validating live revisions…
                  </p>
                ) : !previewData ? (
                  <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] py-8 text-center">
                    Select a changeset on the left to inspect its visual UML &amp; architecture diff.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#ECEEE9] dark:border-[#222730] pb-3">
                      <div>
                        <h3 className="text-sm font-semibold">{previewData.title}</h3>
                        {previewData.summary && (
                          <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] mt-0.5">
                            {previewData.summary}
                          </p>
                        )}
                        <p className="text-[10px] font-mono text-[#5B6370] dark:text-[#8E98A8] mt-1">
                          SHA-256: {previewData.changesetHash.slice(0, 24)}… · Status: {previewData.status.toUpperCase()}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {previewData.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={actionBusy || previewData.staleConflicts.length > 0}
                              onClick={() => handleApproveProposal(false)}
                              className="rounded-md border border-blue-500 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 disabled:opacity-40 cursor-pointer"
                            >
                              Approve Only
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy || previewData.staleConflicts.length > 0}
                              onClick={() => handleApproveProposal(true)}
                              className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
                            >
                              Approve &amp; Apply
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={handleRejectProposal}
                              className="rounded-md border border-red-500/40 px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {previewData.status === 'approved' && (
                          <button
                            type="button"
                            disabled={actionBusy || !previewData.canApply}
                            onClick={handleApplyApproved}
                            className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                          >
                            Apply Approved Changeset
                          </button>
                        )}
                      </div>
                    </div>

                    <VisualChangesetPreview preview={previewData} />
                  </>
                )}
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <div className="space-y-4">
              {rollbackCheck && (
                <div className="rounded-lg border border-blue-500/40 bg-white dark:bg-[#13161B] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold">
                      Rollback Conflict Check: {rollbackCheck.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setRollbackCheck(null)}
                      className="text-xs text-[#5B6370] dark:text-[#8E98A8] cursor-pointer"
                    >
                      Close
                    </button>
                  </div>

                  {rollbackCheck.conflictCount > 0 ? (
                    <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300">
                      {rollbackCheck.conflictCount} entity(ies) have newer edits since this MCP changeset and will NEVER be overwritten. You may safely roll back only the {rollbackCheck.safeCount} untouched entity(ies).
                    </div>
                  ) : (
                    <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                      All {rollbackCheck.safeCount} entity(ies) match their applied revisions — full rollback is safe.
                    </div>
                  )}

                  <ul className="divide-y divide-[#ECEEE9] dark:divide-[#1E232C] text-xs max-h-48 overflow-y-auto">
                    {rollbackCheck.items.map((item) => (
                      <li key={item.docPath} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono truncate">{item.label}</span>
                        {item.hasConcurrentHumanEdit ? (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                            Preserved ({item.reason})
                          </span>
                        ) : (
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0">
                            Safe to restore (rev {item.appliedNewRev})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>

                  <div className="flex items-center gap-2">
                    {rollbackCheck.conflictCount === 0 ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleExecuteRollback(rollbackCheck.auditId, false)}
                        className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
                      >
                        Confirm Full Rollback
                      </button>
                    ) : rollbackCheck.safeCount > 0 ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleExecuteRollback(rollbackCheck.auditId, true)}
                        className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500 cursor-pointer"
                      >
                        Safe Partial Rollback ({rollbackCheck.safeCount} untouched only)
                      </button>
                    ) : null}
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] divide-y divide-[#ECEEE9] dark:divide-[#1E232C]">
                {(statusData?.auditLogs || []).length === 0 ? (
                  <p className="p-6 text-xs text-center text-[#5B6370] dark:text-[#8E98A8]">
                    No MCP changesets have been applied yet.
                  </p>
                ) : (
                  (statusData?.auditLogs || []).map((a) => (
                    <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold truncate">{a.title}</span>
                          <span className="font-mono text-[10px] uppercase text-[#5B6370] dark:text-[#8E98A8]">
                            {a.source} · {a.result}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8] mt-0.5">
                          {a.affectedCount} entities · hash {a.changesetHash.slice(0, 12)}…
                          {a.createdAt ? ` · ${new Date(a.createdAt).toLocaleString()}` : ''}
                        </p>
                        {a.rollbackSummary && (
                          <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                            {a.rollbackSummary}
                          </p>
                        )}
                      </div>
                      {a.result === 'applied' && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleInspectRollback(a.id)}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-md border border-[#D4D7D0] dark:border-[#2A303B] px-3 py-1.5 text-xs hover:border-blue-500/60 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Check Rollback
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
