// Monitor Kotłownia 1.5 — szybki monitoring
var hosts={}, state={}, misses={}, hits={}, addresses=[];
for(var i=1;i<=254;i++)addresses.push("192.168.2."+i);
function refresh(){
 var rows=JSON.parse(leases());
 rows.forEach(function(r){
  if(/^192\.168\.2\.\d+$/.test(r.address||"")){
   var oct=Number(r.address.split(".")[3]);
   if(oct>=1&&oct<=254)hosts[r.address]={name:r["host-name"]||r.comment||"Brak nazwy",mac:r["mac-address"]||""};
  }
 });
}
function label(ip){var h=hosts[ip]||{name:"Brak nazwy",mac:""};return h.name+" | "+ip+(h.mac?" | "+h.mac:"");}
function probe(list){
 var result={};
 if(list.length)JSON.parse(scan(JSON.stringify(list))).forEach(function(ip){result[ip]=true;});
 return result;
}
function countHits(p){Object.keys(p).forEach(function(ip){hits[ip]=(hits[ip]||0)+1;});}
emit("Monitor 1.5 | szybki monitoring");
emit("DHCP: pobieranie nazw...");
refresh();
emit("BAZA: wykrywanie urządzeń w podsieci...");
var first=probe(addresses);countHits(first);
var candidates=Object.keys(first);
Object.keys(hosts).forEach(function(ip){if(!first[ip])candidates.push(ip);});
emit("BAZA 1/3: "+Object.keys(first).length+" odpowiedzi.");
for(var n=2;n<=3&&active();n++){
 var p=probe(candidates);countHits(p);
 emit("BAZA "+n+"/3: "+Object.keys(p).length+" odpowiedzi.");
}
Object.keys(hits).forEach(function(ip){if(hits[ip]>=2)state[ip]=true;});
var tracked=Object.keys(state);
if(active()&&!tracked.length)throw Error("Brak stabilnych hostów. Sprawdź Wi-Fi.");
if(active())emit("GOTOWY: "+tracked.length+" urządzeń. Możesz odłączać przewody.");
var gateway="192.168.2.1";
var lastSummary=0,lastRefresh=Date.now(),lastFull=0,lastFullDuration=0;
var lostGateway=false,emptyScans=0,networkUnknown=false;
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
 emit("BŁĄD: niedostępne po 10 dodatkowych próbach: "+label(ip));
 if(ip===gateway){
  lostGateway=true;
  emit("UWAGA: Kotłownia niedostępna z telefonu. Nadal skanuję lokalne urządzenia.");
 }
}
while(active()){
 var now=Date.now();
 // Regularne skany są przeplatane z celowanymi próbami, nie czekają na zakończenie wszystkich 10.
 if(!Object.keys(misses).length||now-lastFull>=2000||networkUnknown){
  var started=Date.now(),present=probe(tracked);
  if(!active())break;
  lastFull=Date.now();lastFullDuration=lastFull-started;
  if(Object.keys(present).length===0){
   emptyScans++;
   misses={};
   if(emptyScans>=3&&!networkUnknown){
    emit("UWAGA: żaden host nie odpowiada. Stan sieci nieznany — nadal skanuję.");
    networkUnknown=true;
   }
   sleep(500);continue;
  }
  emptyScans=0;
  if(networkUnknown){
   emit("POŁĄCZENIE: urządzenia znów odpowiadają. Kontynuuję monitoring.");
   networkUnknown=false;
  }
  tracked.forEach(function(ip){
   if(present[ip])answered(ip);
   else if(state[ip]&&!Object.prototype.hasOwnProperty.call(misses,ip))misses[ip]=0;
  });
 }
 // Wyłącznie IP podejrzane, równolegle w ramach istniejącego skanera.
 var suspects=Object.keys(misses);
 if(suspects.length){
  var retry=probe(suspects);
  if(!active())break;
  suspects.forEach(function(ip){
   if(retry[ip])answered(ip);
   else{
    misses[ip]++;
    if(misses[ip]>=10)confirmOffline(ip);
   }
  });
 }
 if(Date.now()-lastSummary>=5000){
  var pending=Object.keys(misses).length,online=0,offline=0;
  tracked.forEach(function(ip){
   if(!state[ip])offline++;
   else if(!Object.prototype.hasOwnProperty.call(misses,ip))online++;
  });
  emit("STAN: "+online+"/"+tracked.length+" online | "+offline+" offline"+(pending?" | "+pending+" do potwierdzenia":"")+(lostGateway?" | bez Kotłowni":"")+" | skan "+(lastFullDuration/1000).toFixed(1)+" s");
  lastSummary=Date.now();
 }
 if(!lostGateway&&!Object.prototype.hasOwnProperty.call(misses,gateway)&&!Object.keys(misses).length&&Date.now()-lastRefresh>=60000){
  try{refresh();}catch(e){emit("UWAGA: nie udało się odświeżyć DHCP.");}
  lastRefresh=Date.now();
 }
 sleep(Object.keys(misses).length?250:300);
}
