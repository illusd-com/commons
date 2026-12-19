'use client';

export type OfficialCard = {
  handle: string;
  name: string;
  bio?: string;
  encryptionMode: 'team' | 'ec1';
  badge: string | null;
  founder: boolean;
  genesis: boolean;
  fingerprint: string;
  website?: string | null;
  circuit?: boolean;
  subscribers?: number;
  menu?: { id: string; action: string; label: string; url?: string }[];
};

export function modeKey(mode: string) {
  return mode === 'ec1' ? 'oa.modeEc1' : 'oa.modeTeam';
}

export function badgeKey(account: { badge: string | null; founder: boolean }) {
  if (account.badge === 'genesis') return 'oa.badgeGenesis';
  if (account.badge === 'personal') return 'oa.badgePersonal';
  if (account.badge === 'team_project') return 'oa.badgeTeamProject';
  if (account.badge === 'team_org') return 'oa.badgeTeamOrg';
  if (account.founder) return 'oa.badgeFounder';
  return '';
}

export function IdentityCard({ account, t, onClose }: { account: OfficialCard; t: (key: string) => string; onClose: () => void }) {
  const key = badgeKey(account);
  return (
    <div className="identity-scrim" onClick={onClose}>
      <article className="identity-card glass" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('oa.fingerprint')}>
        <div className="top">
          <h2>{account.name}</h2>
          <button type="button" className="btn" onClick={onClose}>{t('common.close')}</button>
        </div>
        <p className="faint">@{account.handle}</p>
        {key ? <p>{t(key)}</p> : null}
        {account.founder && account.badge ? <p>{t('oa.badgeFounder')}</p> : null}
        {account.circuit ? <p>{t('oa.circuit')}</p> : null}
        <p className="faint">{t(modeKey(account.encryptionMode))}</p>
        <p className="faint">{t('oa.fingerprint')}</p>
        <p className="fp">{account.fingerprint}</p>
      </article>
    </div>
  );
}
