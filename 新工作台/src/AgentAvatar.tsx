export function AgentAvatar({size=44}:{size?:number}) {
  return <svg className="agent-avatar" width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <rect width="40" height="40" rx="12" fill="var(--ui-active)"/>
    <g stroke="var(--ui-accent)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 26 15.4 9l5.3 11 2.4-4.5 8.5 14H8"/>
      <path d="M9 22c6-2.5 10.3 4.5 18.5 1"/>
    </g>
    <path d="M29 5c.7 4.3 2 5.6 6 6.4-4 .7-5.3 2-6 6.3-.7-4.3-2-5.6-6-6.3C27 10.6 28.3 9.3 29 5Z" fill="var(--ui-accent)"/>
  </svg>
}
