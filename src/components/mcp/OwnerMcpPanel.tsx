import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Copy,
  RefreshCw,
  RotateCcw,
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

type ClientTab = 'claude-desktop' | 'claude-code' | 'codex' | 'cursor' | 'gemini-cli' | 'chatgpt';

export const OwnerMcpPanel: React.FC<OwnerMcpPanelProps> = ({ open, user, onClose }) => {
  const { toast, confirm } = useStudioFeedback();
  const [tab, setTab] = useState<'connect' | 'proposals' | 'audit'>('connect');
  const [clientTab, setClientTab] = useState<ClientTab>('claude-desktop');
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
    'claude-desktop': {
      title: 'Claude Desktop',
      authNote: 'Add as a custom connector (OAuth 2.1). It also becomes available on claude.ai with the same account.',
      snippet: `Settings → Connectors → Add custom connector\n\nName: Heckmeck Studio\nURL: ${mcpUrl}\n\nThen click Connect and sign in with the workspace owner account.`,
    },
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
        'Uses OAuth 2.1 (RFC 9728 + RFC 8414 + DCR + PKCE). Requires your published HTTPS Cloud Run URL and a ChatGPT plan that supports custom MCP connectors.',
      snippet: `MCP Server URL:\n${mcpUrl}\n\nAuthentication:\nOAuth 2.1 (auto-discovered via ${statusData?.oauthDiscoveryUrl || `${window.location.origin}/.well-known/oauth-protected-resource`})`,
    },
  };

  const formatStatus = (val: string) =>
    val
      .split('_')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' ');

  return (
    <div
      onClick={onClose}
      className="studio-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Remote MCP Access"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal-in w-full max-w-5xl h-[88vh] flex flex-col rounded-[14px] border border-[#E2E4DF] dark:border-[#242933] bg-white dark:bg-[#13161B] text-[#14171C] dark:text-[#ECEFF4] shadow-[0_24px_64px_rgba(0,0,0,0.32)] overflow-hidden"
      >
        {/* Unified Top Area & Underline Tabs */}
        <div className="px-6 pt-5 border-b border-[#E7E8E4] dark:border-[#222730]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] truncate">
                Remote MCP Access
              </h2>
              <span className="hidden sm:inline text-xs font-mono text-[#666E7B] dark:text-[#8A94A6] truncate">
                {statusData?.ownerEmail || user.email}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={loadStatus}
                disabled={loading}
                className="studio-btn-ghost px-2.5 py-1.5 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <StudioTooltip label="Close" shortcut="Esc" side="bottom">
                <button
                  type="button"
                  aria-label="Close Remote MCP Access"
                  onClick={onClose}
                  className="studio-btn-ghost p-1.5 -mr-1.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </StudioTooltip>
            </div>
          </div>

          <div className="flex items-center gap-6 mt-3 -mb-px">
            {(
              [
                { id: 'connect', label: 'Connection' },
                {
                  id: 'proposals',
                  label: pendingCount > 0 ? `Proposals (${pendingCount})` : 'Proposals',
                },
                { id: 'audit', label: 'History & Rollback' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`pb-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  tab === t.id
                    ? 'border-[#181B20] dark:border-[#ECEFF4] text-[#14171C] dark:text-[#ECEFF4]'
                    : 'border-transparent text-[#666E7B] dark:text-[#8A94A6] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Feedback Banners */}
        {(error || actionNotice) && (
          <div className="px-6 pt-4 space-y-2">
            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/[0.06] px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
                <span className="min-w-0 break-words">{error}</span>
                <button
                  type="button"
                  onClick={loadStatus}
                  disabled={loading}
                  className="studio-btn-ghost text-red-700 dark:text-red-300 px-2 py-1 text-xs shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                  Retry
                </button>
              </div>
            )}
            {actionNotice && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                {actionNotice}
              </div>
            )}
          </div>
        )}

        {/* Main Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
          {tab === 'connect' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              {/* Left: Connection & Client Snippets */}
              <div className="lg:col-span-7 space-y-6">
                {statusData && !statusData.persistentKeyConfigured && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/[0.07] p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium">Set MCP_MASTER_KEY for persistence</p>
                      <p className="text-[11px] mt-0.5 leading-relaxed opacity-90">
                        Add a 32+ character secret named <code className="font-mono">MCP_MASTER_KEY</code> in AI Studio Secrets so issued OAuth grants and access tokens survive server restarts.
                      </p>
                    </div>
                  </div>
                )}

                {/^https?:\/\/ais-(dev|pre)-/i.test(mcpUrl) && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/[0.08] p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <div>
                      <p className="font-medium">Private Preview URL — Publish to Cloud Run First</p>
                      <p className="text-[11px] mt-0.5 leading-relaxed opacity-90">
                        This <code className="font-mono">ais-dev-</code> / <code className="font-mono">ais-pre-</code> URL sits behind Google AI Studio&apos;s cookie login gateway, which redirects external CLIs to an HTML page. Publish to Cloud Run and use your published <code className="font-mono">https://&lt;your-app&gt;.run.app/api/mcp</code> URL instead.
                      </p>
                    </div>
                  </div>
                )}

                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
                      Endpoint URL
                    </h3>
                    <span className="text-[11px] font-mono text-[#767F8D] dark:text-[#7E8899]">
                      UID: {statusData?.ownerUid || user.uid}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 rounded-lg bg-[#F8F8F6] dark:bg-[#0D0F12] border border-[#E5E7E2] dark:border-[#242933] px-3 py-2 text-xs font-mono truncate">
                      {mcpUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText('url', mcpUrl)}
                      className="studio-btn-secondary px-3 py-2 text-xs shrink-0"
                    >
                      {copiedId === 'url' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === 'url' ? 'Copied' : 'Copy URL'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#666E7B] dark:text-[#8A94A6] leading-relaxed">
                    External CLI and cloud clients should connect to your published HTTPS Cloud Run URL. Works even when Heckmeck Studio is closed in your browser.
                  </p>
                </section>

                {/* Client Config Snippets */}
                <section className="pt-5 border-t border-[#ECEEE9] dark:border-[#222730] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
                      Client Setup
                    </h3>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(clientSnippets) as ClientTab[]).map((cKey) => (
                      <button
                        key={cKey}
                        type="button"
                        onClick={() => setClientTab(cKey)}
                        className={`rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                          clientTab === cKey
                            ? 'bg-[#181B20] text-[#F9F9F8] dark:bg-[#ECEFF4] dark:text-[#111317] font-medium'
                            : 'text-[#5B6370] dark:text-[#8E98A8] hover:bg-[#F2F2EF] dark:hover:bg-[#1B2029]'
                        }`}
                      >
                        {clientSnippets[cKey].title}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#666E7B] dark:text-[#8A94A6] leading-relaxed">
                    {clientSnippets[clientTab].authNote}
                  </p>
                  <div className="relative">
                    <pre className="rounded-lg bg-[#F8F8F6] dark:bg-[#0B0D10] border border-[#E5E7E2] dark:border-[#222730] p-3.5 pr-24 text-[11px] font-mono overflow-x-auto leading-relaxed">
                      {clientSnippets[clientTab].snippet}
                    </pre>
                    <button
                      type="button"
                      onClick={() => copyText(clientTab, clientSnippets[clientTab].snippet)}
                      className="studio-btn-secondary absolute top-2.5 right-2.5 px-2.5 py-1 text-[11px]"
                    >
                      {copiedId === clientTab ? (
                        <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedId === clientTab ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </section>
              </div>

              {/* Right: Scoped Personal Access Tokens & Active Grants */}
              <div className="lg:col-span-5 lg:border-l lg:border-[#ECEEE9] dark:lg:border-[#222730] lg:pl-7 space-y-6">
                <form onSubmit={handleMintPat} className="space-y-3">
                  <h3 className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
                    Personal Access Token
                  </h3>
                  <input
                    type="text"
                    value={patLabel}
                    onChange={(e) => setPatLabel(e.target.value)}
                    placeholder="Token label (e.g. Codex CLI Laptop)"
                    className="w-full rounded-lg border border-[#E5E7E2] dark:border-[#242933] bg-[#F8F8F6] dark:bg-[#0D0F12] px-3 py-2 text-xs focus:outline-none focus:border-[#181B20] dark:focus:border-[#9CA5B4]"
                  />
                  <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={patAllowPropose}
                      onChange={(e) => setPatAllowPropose(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <span>
                      Allow staged write proposals (<code className="font-mono text-[11px]">mcp:propose</code>)
                      <span className="block text-[11px] text-[#666E7B] dark:text-[#8A94A6] mt-0.5">
                        Every proposed change still requires your manual approval before applying.
                      </span>
                    </span>
                  </label>
                  <button
                    type="submit"
                    disabled={actionBusy}
                    className="studio-btn-primary w-full px-3.5 py-2 text-xs"
                  >
                    Create Access Token
                  </button>

                  {mintedToken && (
                    <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/[0.07] p-3 space-y-2">
                      <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Copy this token now — it cannot be shown again.
                      </p>
                      <div className="flex items-center gap-1.5">
                        <code className="flex-1 text-[10px] font-mono break-all bg-white dark:bg-[#0D0F12] border border-emerald-500/20 p-2 rounded-md">
                          {mintedToken}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText('minted', mintedToken)}
                          className="studio-btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]"
                        >
                          {copiedId === 'minted' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  )}
                </form>

                {/* Active & Revoked Grants */}
                <div className="pt-5 border-t border-[#ECEEE9] dark:border-[#222730] space-y-2.5">
                  <h3 className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
                    Issued Grants ({statusData?.grants.length || 0})
                  </h3>
                  {(statusData?.grants || []).length === 0 ? (
                    <p className="text-xs text-[#666E7B] dark:text-[#8A94A6]">
                      No MCP grants issued yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#ECEEE9] dark:divide-[#1E232C] max-h-64 overflow-y-auto">
                      {(statusData?.grants || []).map((g) => (
                        <li key={g.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium truncate">
                              {g.label}
                              {g.revoked && (
                                <span className="ml-2 text-[11px] font-normal text-red-600 dark:text-red-400">
                                  Revoked
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] font-mono text-[#666E7B] dark:text-[#8A94A6] mt-0.5">
                              {g.kind === 'pat' ? 'Token' : 'OAuth'} · {g.scopes.join(', ')}
                            </p>
                          </div>
                          {!g.revoked && (
                            <button
                              type="button"
                              onClick={() => handleRevokeGrant(g)}
                              disabled={actionBusy}
                              className="studio-btn-danger-ghost shrink-0 px-2 py-1 text-[11px]"
                            >
                              <Trash2 className="w-3 h-3" />
                              Revoke Access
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
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-full">
              {/* Proposals List */}
              <div className="lg:col-span-4 lg:border-r lg:border-[#ECEEE9] dark:lg:border-[#222730] lg:pr-5 space-y-2.5">
                <h3 className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8] px-1">
                  Staged Changesets
                </h3>
                {(statusData?.proposals || []).length === 0 ? (
                  <p className="text-xs text-[#666E7B] dark:text-[#8A94A6] px-1 py-4 leading-relaxed">
                    No staged proposals yet. When an external client calls <code className="font-mono">propose_changes</code>, it will appear here for visual review.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {(statusData?.proposals || []).map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectProposal(p.id)}
                          className={`w-full text-left rounded-lg px-3 py-2.5 text-xs transition-colors cursor-pointer ${
                            selectedProposalId === p.id
                              ? 'bg-[#F0F1EE] dark:bg-[#1D222B] text-[#14171C] dark:text-[#ECEFF4]'
                              : 'hover:bg-[#F6F6F4] dark:hover:bg-[#191D24]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium truncate">{p.title}</span>
                            <span className="text-[11px] text-[#666E7B] dark:text-[#8A94A6] shrink-0">
                              {formatStatus(p.status)}
                            </span>
                          </div>
                          <p className="text-[10px] font-mono text-[#767F8D] dark:text-[#7E8899] mt-0.5 truncate">
                            {p.changesetHash.slice(0, 12)}…
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Visual Preview & Explicit Human Approval Controls */}
              <div className="lg:col-span-8 space-y-4">
                {previewLoading ? (
                  <p className="text-xs text-[#666E7B] dark:text-[#8A94A6] py-10 text-center">
                    Building visual before/after preview and checking live revisions…
                  </p>
                ) : !previewData ? (
                  <p className="text-xs text-[#666E7B] dark:text-[#8A94A6] py-10 text-center">
                    Select a changeset on the left to inspect its UML and architecture diff.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#ECEEE9] dark:border-[#222730] pb-4">
                      <div>
                        <h3 className="text-sm font-semibold">{previewData.title}</h3>
                        {previewData.summary && (
                          <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] mt-0.5">
                            {previewData.summary}
                          </p>
                        )}
                        <p className="text-[11px] font-mono text-[#666E7B] dark:text-[#8A94A6] mt-1">
                          SHA-256: {previewData.changesetHash.slice(0, 20)}… · {formatStatus(previewData.status)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {previewData.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={handleRejectProposal}
                              className="studio-btn-danger-ghost px-2.5 py-1.5 text-xs"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy || previewData.staleConflicts.length > 0}
                              onClick={() => handleApproveProposal(false)}
                              className="studio-btn-secondary px-3 py-1.5 text-xs"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy || previewData.staleConflicts.length > 0}
                              onClick={() => handleApproveProposal(true)}
                              className="studio-btn-primary px-3.5 py-1.5 text-xs"
                            >
                              Approve &amp; Apply Now
                            </button>
                          </>
                        )}
                        {previewData.status === 'approved' && (
                          <button
                            type="button"
                            disabled={actionBusy || !previewData.canApply}
                            onClick={handleApplyApproved}
                            className="studio-btn-primary px-3.5 py-1.5 text-xs"
                          >
                            Apply Changes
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
            <div className="space-y-5">
              {rollbackCheck && (
                <div className="rounded-lg border border-[#DCDED9] dark:border-[#2C3340] bg-[#FAFBF9] dark:bg-[#171B22] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold">
                      Rollback Conflict Check · {rollbackCheck.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setRollbackCheck(null)}
                      className="studio-btn-ghost px-2 py-1 text-xs"
                    >
                      Dismiss
                    </button>
                  </div>

                  {rollbackCheck.conflictCount > 0 ? (
                    <div className="rounded-md border border-amber-500/35 bg-amber-500/[0.08] p-2.5 text-xs text-amber-800 dark:text-amber-300">
                      {rollbackCheck.conflictCount} item(s) have newer edits since this changeset and will be preserved. You can safely restore the {rollbackCheck.safeCount} untouched item(s).
                    </div>
                  ) : (
                    <div className="rounded-md border border-emerald-500/35 bg-emerald-500/[0.08] p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                      All {rollbackCheck.safeCount} item(s) match their applied revisions — full rollback is safe.
                    </div>
                  )}

                  <ul className="divide-y divide-[#ECEEE9] dark:divide-[#222730] text-xs max-h-48 overflow-y-auto">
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

                  <div className="flex items-center gap-2 pt-1">
                    {rollbackCheck.conflictCount === 0 ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleExecuteRollback(rollbackCheck.auditId, false)}
                        className="studio-btn-primary px-3.5 py-1.5 text-xs"
                      >
                        Restore All Items
                      </button>
                    ) : rollbackCheck.safeCount > 0 ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleExecuteRollback(rollbackCheck.auditId, true)}
                        className="studio-btn-secondary px-3.5 py-1.5 text-xs"
                      >
                        Restore {rollbackCheck.safeCount} Untouched Items
                      </button>
                    ) : null}
                  </div>
                </div>
              )}

              <div className="divide-y divide-[#ECEEE9] dark:divide-[#1E232C] border-t border-[#ECEEE9] dark:border-[#1E232C]">
                {(statusData?.auditLogs || []).length === 0 ? (
                  <p className="py-10 text-xs text-center text-[#666E7B] dark:text-[#8A94A6]">
                    No MCP changesets have been applied yet.
                  </p>
                ) : (
                  (statusData?.auditLogs || []).map((a) => (
                    <div key={a.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium truncate">{a.title}</span>
                          <span className="text-[11px] text-[#666E7B] dark:text-[#8A94A6]">
                            {a.source === 'mcp' ? 'MCP' : 'Manual'} · {formatStatus(a.result)}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-[#666E7B] dark:text-[#8A94A6] mt-0.5">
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
                          className="studio-btn-secondary shrink-0 px-3 py-1.5 text-xs"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Inspect Rollback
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
