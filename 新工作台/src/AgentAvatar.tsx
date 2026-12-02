import { useId } from 'react'

export function AgentAvatar({size=44}:{size?:number}) {
  const id=useId().replaceAll(':','')
  return <svg className="agent-avatar" width={size} height={size} viewBox="0 0 96 108" fill="none" aria-hidden="true">
    <defs><linearGradient id={id} x1="25" y1="12" x2="73" y2="91" gradientUnits="userSpaceOnUse"><stop stopColor="#79BFFF"/><stop offset=".55" stopColor="#4380F1"/><stop offset="1" stopColor="#244CB8"/></linearGradient></defs>
    <ellipse cx="48" cy="102" rx="25" ry="4" fill="#4EA9DC" opacity=".19"/>
    <path d="M45 16V9" stroke="#9CEBDC" strokeWidth="4" strokeLinecap="round"/>
    <path d="M46 10C40 3 50 0 57 3C57 10 52 14 46 10Z" fill="#85E6BA"/>
    <g className="agent-avatar-body">
      <path d="M24 64C14 69 13 81 19 84C25 85 28 78 29 72M69 66C79 69 83 79 77 83C70 85 69 76 66 72" fill={'url(#'+id+')'} stroke="#91C8FF" strokeWidth="1.5"/>
      <path d="M29 67Q48 59 67 67L65 85Q48 95 31 85Z" fill={'url(#'+id+')'} stroke="#8EBFFF" strokeWidth="1.5"/>
      <path d="M33 86L31 96Q38 101 43 96L44 90M54 90L55 97Q62 100 66 95L63 86" fill="#3F70DE" stroke="#88B9FF" strokeWidth="1.5"/>
      <rect x="14" y="20" width="68" height="49" rx="22" fill={'url(#'+id+')'} stroke="#8FC4FF" strokeWidth="2"/>
      <rect x="10" y="36" width="7" height="18" rx="3.5" fill="#3F6DDD"/><rect x="79" y="36" width="7" height="18" rx="3.5" fill="#3F6DDD"/>
      <rect x="23" y="29" width="50" height="30" rx="11" fill="#112C52" stroke="#9EDEFF" strokeWidth="1.5"/>
      <path d="M31 47L36 40L42 47M53 47L59 40L65 47" stroke="#98F1E9" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M44 51Q48 54 52 51" stroke="#9DF6C9" strokeWidth="2" strokeLinecap="round"/>
      <path d="M36 79Q46 67 59 73Q56 86 43 84M38 84L52 76" fill="#99F0CA" stroke="#D1FFE6" strokeWidth="1.4" strokeLinecap="round"/>
    </g>
  </svg>
}
