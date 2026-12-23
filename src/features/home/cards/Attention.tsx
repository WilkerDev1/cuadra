import type { HomeCardProps } from '../../../app/registry/types';
import { Attention } from '../components/Side';
import { useAttentionLines } from '../useHomeModel';
import { useCardData } from './data';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const d = useCardData(layout)?.d;
  const items = useAttentionLines();
  return d === undefined || items === undefined ? null : <Attention items={items} currency={d.currency} {...(layout === 'narrow' ? { className: 'home-att--mob' } : {})} />;
}
