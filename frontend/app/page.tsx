import type { Metadata } from 'next';
import { LandingPage } from '@/components/landing/landing-page';

export const metadata: Metadata = {
  title: 'PromoAI Studio — Transform Your Projects Into Professional Videos With AI',
  description:
    'PromoAI Studio analyses your documentation or repository and turns it into marketing scripts, storyboards and presenter-led videos. Self-hosted, open-model first.',
};

export default function HomePage() {
  return <LandingPage />;
}
