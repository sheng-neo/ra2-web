import { useRef } from 'react';
import { alertCards } from '../../core/alert';
import { guideChoice } from '../../core/medGuide';
import { crisisDial, emergencyDial, emergencyRegion } from '../../core/triage';
import { deviceTz } from '../db';
import type { Profile } from '../../core/types';
import { ackTriage } from '../actions';
import { features } from '../features';
import { useT } from '../i18n';
import { useModalFocus, useScrollLock } from '../modal';
import { setUi, useUi } from '../store';

/** 危险症状分诊卡。全屏、警示色，是"不显示红色警告"规则的唯一例外。 */
export function TriageModal({ profile }: { profile: Profile }) {
  const { triage, guide } = useUi();
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const where = emergencyRegion(deviceTz(), profile.region);
  // Which cards the hits show depends on the build: the card of each rule, or one fixed card (core/alert.ts).
  const cards = triage ? alertCards(triage.hits, where, t.lang, features.triageDetailCards, triage.wrote === true) : [];
  const open = Boolean(triage && cards.length > 0);
  const guideOpen = Boolean(features.guideWarningSigns && guide);
  useScrollLock(open);
  useModalFocus(open, dialogRef, titleRef, { layer: 2, focusInitialOnReveal: true });
  if (!triage || !cards.length) return null;
  const emergency = cards.some((c) => c.card.showEmergency);
  const num = emergencyDial(where);
  // The crisis card also gets a call button for the crisis line (988 in the US), so nobody has to dial it by hand.
  const crisisNum = cards.some((c) => c.key === 'crisis') ? crisisDial(where) : null;
  return (
    <div
      ref={dialogRef}
      className="triage-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label={t('triage.aria')}
      aria-hidden={guideOpen || undefined}
      inert={guideOpen || undefined}
    >
      <div className={`triage ${cards[0].level}`}>
        {cards.map(({ key, card }, i) => (
          <div key={key} className="triage-item">
            <h2 ref={i === 0 ? titleRef : undefined} tabIndex={i === 0 ? -1 : undefined}>
              {card.title}
            </h2>
            <p>{card.body}</p>
          </div>
        ))}
        <p className="fine">{t('triage.note')}</p>
        {/* The whole list of the Medication Guide, never the one item a rule may stand for: the app does not say which it is. Not on a crisis card. */}
        {features.guideWarningSigns && cards.some((c) => c.key !== 'crisis') && guideChoice(profile.regimen, profile.region).kind !== 'none' && (
          <button type="button" className="btn block guide-open" onClick={() => setUi({ guide: true })}>
            {t('guide.open')}
          </button>
        )}
        <div className="row wrap">
          {emergency && num !== null && (
            <a className="btn danger" href={`tel:${num}`}>
              {t('triage.call', { number: num })}
            </a>
          )}
          {crisisNum !== null && (
            <a className="btn danger crisis-call" href={`tel:${crisisNum}`}>
              {t('triage.call', { number: crisisNum })}
            </a>
          )}
          <button type="button" className="btn" onClick={() => void ackTriage(triage.rowId)}>
            {t('triage.ack')}
          </button>
        </div>
      </div>
    </div>
  );
}
