import type { HomeCardProps } from '../../../app/registry/types';
import { Attention } from '../components/Side';
import { useAttention, useHomeLinks } from '../useHomeModel';
import { useCardData } from './data';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const links = useHomeLinks();
  const d = useCardData(layout)?.d;
  const items = useAttention(d, links);
  return d === undefined ? null : <Attention items={items} currency={d.currency} {...(layout === 'narrow' ? { className: 'home-att--mob' } : {})} />;
}
