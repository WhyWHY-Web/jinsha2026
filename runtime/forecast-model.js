

export function forecastUsable(snapshot                 , now=Date.now()) {
  return Number.isFinite(Date.parse(snapshot.retrievedAt)) && Date.parse(snapshot.retrievedAt)<=now+300_000
    && now-Date.parse(snapshot.retrievedAt)<=12*3_600_000 && Date.parse(snapshot.validTo)>now
}

export function forecastDays(station                , now=Date.now()) {
  const groups = new Map                                 ()
  for (const hour of station.hours) {
    if (Date.parse(hour.time)+3_600_000<=now) continue
    // Use the study area's calendar; the source's hourly timestamps remain UTC.
    const date = new Date(Date.parse(hour.time)+8*3_600_000).toISOString().slice(0,10)
    const rows = groups.get(date) ?? []
    rows.push(hour);groups.set(date,rows)
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([date,rows])=>{
    const numbers = (key                                          ) => rows.map(row=>row[key]).filter((n)            =>n!==null && Number.isFinite(n))
    const completeSum = (key                      ) => numbers(key).length===rows.length ? numbers(key).reduce((a,b)=>a+b,0) : null
    const precip=completeSum('precipitation'),et0=completeSum('et0')
    const temperatures=numbers('temperature'),vpds=numbers('vpd')
    return {date,hours:rows.length,temperatureCount:temperatures.length,vpdCount:vpds.length,precipitationCount:numbers('precipitation').length,et0Count:numbers('et0').length,
      minTemperature:temperatures.length ? Math.min(...temperatures) : null,
      maxTemperature:temperatures.length ? Math.max(...temperatures) : null,
      maxVpd:vpds.length ? Math.max(...vpds) : null,precipitation:precip,et0,
      balance:precip===null || et0===null ? null : precip-et0,
      from:rows[0].time,to:rows.at(-1) .time}
  })
}

export function forecastPeriod(station                , day='', now=Date.now()) {
  const days=forecastDays(station,now).filter(row=>!day || row.date===day)
  const hours=days.reduce((sum,row)=>sum+row.hours,0)
  const sum=(key                      )=>days.length && days.every(row=>row[key]!==null)?days.reduce((sum,row)=>sum+row[key] ,0):null
  const precipitation=sum('precipitation'),et0=sum('et0')
  const temperatures=days.flatMap(row=>row.maxTemperature===null?[]:[row.maxTemperature])
  return {days,hours,precipitation,et0,balance:precipitation===null || et0===null?null:precipitation-et0,
    maxTemperature:temperatures.length?Math.max(...temperatures):null,
    temperatureCount:days.reduce((sum,row)=>sum+row.temperatureCount,0),
    precipitationCount:days.reduce((sum,row)=>sum+row.precipitationCount,0),et0Count:days.reduce((sum,row)=>sum+row.et0Count,0)}
}

export function compareForecastStations(stations                  ,day='',now=Date.now()) {
  const times=stations.map(station=>new Set(station.hours.filter(hour=>Date.parse(hour.time)+3_600_000>now && (!day || new Date(Date.parse(hour.time)+8*3_600_000).toISOString().slice(0,10)===day)).map(hour=>hour.time)))
  const common=new Set([...(times[0] ?? [])].filter(time=>times.every(set=>set.has(time))))
  return stations.map(station=>({station,...forecastPeriod({...station,hours:station.hours.filter(hour=>common.has(hour.time))},day,now)}))
    .sort((a,b)=>a.balance===null?b.balance===null?a.station.id.localeCompare(b.station.id):1:b.balance===null?-1:a.balance-b.balance)
}
