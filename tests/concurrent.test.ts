import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mergeCompanyData} from '../lib/concurrent';
import {diffRecords} from '../lib/records';
import {readFileSync} from 'node:fs';
import {emptyData} from '../lib/data';
import {filterFleet} from '../lib/fleetFilters';
import {DUMMY_EXPENSES} from '../constants';
test('conciliação preserva cadastros simultâneos e rejeita alterações concorrentes no mesmo registro',()=>{
 const base={...emptyData(),drivers:[{id:'1',name:'A'}]};
 const local={...base,drivers:[{id:'1',name:'B'}]};
 const remote={...base,revision:2,drivers:[...base.drivers,{id:'2',name:'C'}]};
 assert.deepEqual(mergeCompanyData(base,local,remote).drivers,[{id:'1',name:'B'},{id:'2',name:'C'}]);
 assert.throws(()=>mergeCompanyData(base,local,{...base,drivers:[{id:'1',name:'D'}]}),/mesmo registro/);
 assert.equal(mergeCompanyData(base,{...base,drivers:[]},remote).drivers.length,1);
});
test('busca por NF e motorista combina período e placa sem modificar a base',()=>{
 const expense={...DUMMY_EXPENSES[0],invoice:'3650',date:'2026-10-01',licensePlate:'ABC1234',driverId:'d'};
 const filters={query:'adenilson',driver:'d',plate:'ABC1234',from:'2026-10-01',to:'2026-10-31'};
 assert.equal(filterFleet([expense],[{id:'d',name:'Adénilson'}],filters).length,1);
 assert.equal(filterFleet([expense],[],{...filters,query:'3650',to:'2026-09-30'}).length,0);
});
test('salvar por registro envia só o que mudou e marca exclusões sem apagar',()=>{
 const m=(id:string,description:string)=>({id,truckId:'t',date:'2026-12-16',type:'preventive' as const,description,cost:0,odometer:0,status:'pending' as const});
 const base={...emptyData(),maintenance:[m('1','A'),m('2','B'),m('3','C')]};
 const local={...base,maintenance:[m('novo','N'),m('1','A editada'),m('2','B')]};
 const changes=diffRecords(base,local,-1000);
 assert.deepEqual(changes.map(c=>[c.id,c.data===null?'excluído':(c.data as any).description,c.position]),[['novo','N',-1000],['1','A editada',0],['3','excluído',0]]);
 assert.deepEqual(diffRecords(base,base),[]);
 assert.deepEqual(diffRecords({...emptyData(),trackingData:[]},{...emptyData(),trackingData:[{driverId:'d'} as any]},-5).map(c=>c.id),['d']);
 assert.equal(readFileSync('lib/records.ts','utf8'),readFileSync('supabase/functions/gia-api/lib/records.ts','utf8'));
});
