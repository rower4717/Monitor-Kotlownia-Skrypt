// Monitor Kotłownia 2.3 — trwała lista i szybki monitoring
var hosts={}, state={}, misses={}, addresses=[];
for(var i=1;i<=254;i++)addresses.push("192.168.2."+i);
function refreshRows(rows){
 rows.forEach(function(r){
  if(/^192\.168\.2\.\d+$/.test(r.address||"")){
   var oct=Number(r.address.split(".")[3]);
   if(oct>=1&&oct<=254){
    var old=hosts[r.address]||{},mac=r["mac-address"]||old.mac||"",same=!old.mac||!mac||old.mac.toUpperCase()===mac.toUpperCase();
    hosts[r.address]={name:r["host-name"]||r.comment||(same?old.name:"")||"Brak nazwy",mac:mac};
   }
  }
 });
}
function refresh(){refreshRows(JSON.parse(leases()));}
function label(ip){var h=hosts[ip]||{name:"Brak nazwy",mac:""};return h.name+" | "+ip+(h.mac?" | "+h.mac:"");}
function probe(list){
 var result={};
 if(list.length)JSON.parse(scan(JSON.stringify(list))).forEach(function(ip){result[ip]=true;});
 return result;
}
emit("Monitor 2.3 | szybki monitoring i trwała lista");
var timing={pingCount:5,pingTimeout:300,retryDelay:100,scanDelay:200,fullInterval:500,summaryInterval:5000,dhcpInterval:60000};
if(typeof monitorSettings==="function"){
 var saved=JSON.parse(monitorSettings());
 Object.keys(timing).forEach(function(k){if(typeof saved[k]==="number"&&isFinite(saved[k])&&saved[k]>0)timing[k]=saved[k];});
}
emit("STAN: alarm po "+timing.pingCount+" nieudanych pingach | limit pingu "+timing.pingTimeout+" ms | przerwa "+timing.retryDelay+" ms");
var remembered={};
if(typeof rememberedDevices==="function"){
 var savedRows=JSON.parse(rememberedDevices());
 savedRows.forEach(function(r){if(addresses.indexOf(r.ip)>=0){remembered[r.ip]=true;hosts[r.ip]={name:r.autoName||r.name||"Brak nazwy",mac:r.mac||""};}});
}
emit("DHCP: pobieranie nazw...");
try{refresh();}catch(e){emit("UWAGA: DHCP niedostępne — skanuję zapamiętane adresy i podsieć.");}
emit("BAZA: pełne skanowanie podsieci...");
var first=probe(addresses);
Object.keys(first).forEach(function(ip){state[ip]=true;});
emit("BAZA: "+Object.keys(first).length+" odpowiedzi.");
// Ponów tylko adresy z DHCP, które nie odpowiedziały w pełnym skanie.
var candidates=Object.keys(hosts).filter(function(ip){return !first[ip];});
if(active()&&candidates.length){
 var recovered=probe(candidates);
 Object.keys(recovered).forEach(function(ip){state[ip]=true;});
 if(Object.keys(recovered).length)emit("BAZA: dodatkowo wykryto "+Object.keys(recovered).length+" urządzeń.");
}
if(active()&&!Object.keys(state).length)throw Error("Brak odpowiedzi hostów. Stan sieci nieznany; lista zachowana.");
Object.keys(remembered).forEach(function(ip){if(!state[ip]){state[ip]=true;misses[ip]=0;}});
var tracked=Object.keys(state);
emit("BAZA: zapamiętane adresy "+Object.keys(remembered).length+" | monitorowane "+tracked.length+" | do potwierdzenia "+Object.keys(misses).length);
if(active())emit("BAZA GOTOWA: "+tracked.length+" urządzeń; trwa weryfikacja dostępności.");
var gateway="192.168.2.1";
var fast=typeof scanFast==="function";
var asyncDhcp=typeof requestLeaseRefresh==="function"&&typeof pollLeaseRefresh==="function";
if(!fast)emit("UWAGA: do szybkiego wykrywania potrzebny APK 2.1. Na starszym APK próby trwają dłużej.");
var lastSummary=0,lastRefresh=Date.now(),lastFull=0,lastFullDuration=0;
var lostGateway=false,emptyScans=0,networkUnknown=false;
var lastCounts="",lastInventory="",readyAnnounced=false;
function inventoryRows(forceUnknown){
 return tracked.slice().sort(function(a,b){return Number(a.split(".")[3])-Number(b.split(".")[3]);}).map(function(ip){
  var h=hosts[ip]||{};
  return {ip:ip,name:h.name||"Brak nazwy",mac:h.mac||"",status:forceUnknown||networkUnknown?"NIEZNANY":!state[ip]?"OFFLINE":Object.prototype.hasOwnProperty.call(misses,ip)?"DO POTWIERDZENIA":"ONLINE"};
 });
}
function publishInventory(){
 if(typeof setDeviceInventory!=="function"||!active())return;
 var json=JSON.stringify(inventoryRows(false));
 if(json!==lastInventory){setDeviceInventory(json);lastInventory=json;}
}
function diagnosticRound(result,baseline,forceUnknown){
 if(typeof recordDiagnostics!=="function"||!active())return;
 recordDiagnostics(JSON.stringify({rows:inventoryRows(forceUnknown),samples:result&&result.samples?result.samples:[],baseline:baseline}));
}
function countDevices(){
 var pending=Object.keys(misses).length,online=0,offline=0;
 tracked.forEach(function(ip){
  if(!state[ip])offline++;
  else if(!Object.prototype.hasOwnProperty.call(misses,ip))online++;
 });
 return {online:online,offline:offline,pending:pending};
}
function publishCounts(counts){
 publishInventory();
 if(typeof setDeviceCounts!=="function"||!active())return;
 var key=networkUnknown?"unknown":[counts.online,counts.offline,counts.pending].join("/");
 if(key===lastCounts)return;
 setDeviceCounts(counts.online,counts.offline,counts.pending,networkUnknown);
 lastCounts=key;
}
publishCounts(countDevices());
diagnosticRound(null,true,false);
// Read additional identification after baseline, without delaying monitoring.
if(asyncDhcp&&active())requestLeaseRefresh();
function answered(ip){
 delete misses[ip];
 if(!state[ip]){
  state[ip]=true;
  emit("POŁĄCZENIE: ponownie dostępne: "+label(ip));
  if(ip===gateway)lostGateway=false;
 }
}
function confirmOffline(ip){
 delete misses[ip];
 state[ip]=false;
 emit("BŁĄD: niedostępne po "+timing.pingCount+" próbach: "+label(ip));
 if(ip===gateway){
  lostGateway=true;
  emit("UWAGA: Kotłownia niedostępna z telefonu. Nadal skanuję lokalne urządzenia.");
 }
}
function round(list){
 if(fast)return JSON.parse(scanFast(JSON.stringify(list)));
 var result=probe(list);
 return {online:Object.keys(result),missed:list.filter(function(ip){return !result[ip];})};
}
while(active()){
 var started=Date.now(),suspects=Object.keys(misses);
 var full=!suspects.length||started-lastFull>=timing.fullInterval||networkUnknown;
 var result=round(full?tracked:suspects);
 if(!active())break;
 if(full){
  lastFull=Date.now();lastFullDuration=lastFull-started;
  // Brak jakiejkolwiek odpowiedzi nie potwierdza odłączenia poszczególnych urządzeń.
  if(!result.online.length){
   emptyScans++;
   if(emptyScans>=3&&!networkUnknown){
    emit("UWAGA: żaden host nie odpowiada. Stan sieci nieznany — nadal skanuję.");
    networkUnknown=true;
    publishCounts(countDevices());
   }
   diagnosticRound(result,false,true);
   sleep(100);continue;
  }
  emptyScans=0;
  if(networkUnknown){
   emit("POŁĄCZENIE: urządzenia znów odpowiadają. Kontynuuję monitoring.");
   networkUnknown=false;
  }
 }
 result.online.forEach(answered);
 result.missed.forEach(function(ip){
  if(state[ip]){
   misses[ip]=(misses[ip]||0)+1;
   if(misses[ip]>=timing.pingCount)confirmOffline(ip);
  }
 });
 var counts=countDevices();
 publishCounts(counts);
 diagnosticRound(result,false,false);
 if(!readyAnnounced&&!networkUnknown&&!counts.pending&&counts.online>0){readyAnnounced=true;emit("GOTOWY: "+tracked.length+" urządzeń. Możesz odłączać przewody.");}
 if(Date.now()-lastSummary>=timing.summaryInterval){
  var pending=counts.pending,online=counts.online,offline=counts.offline;
  emit("STAN: "+online+"/"+tracked.length+" online | "+offline+" offline"+(pending?" | "+pending+" do potwierdzenia":"")+(lostGateway?" | bez Kotłowni":"")+" | skan "+(lastFullDuration/1000).toFixed(1)+" s");
  lastSummary=Date.now();
 }
 if(asyncDhcp){
  var rows=pollLeaseRefresh();
  if(rows){try{refreshRows(JSON.parse(rows));publishInventory();}catch(e){emit("UWAGA: nie udało się odświeżyć DHCP.");}}
 }
 if(!lostGateway&&!Object.keys(misses).length&&Date.now()-lastRefresh>=timing.dhcpInterval){
  if(asyncDhcp)requestLeaseRefresh();
  else try{refresh();publishInventory();}catch(e){emit("UWAGA: nie udało się odświeżyć DHCP.");}
  lastRefresh=Date.now();
 }
 sleep(Object.keys(misses).length?timing.retryDelay:timing.scanDelay);
}
