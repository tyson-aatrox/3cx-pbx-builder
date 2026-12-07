import test from 'node:test';
import assert from 'node:assert/strict';
import {validDid,importedDids,routeDescription,reservations,validateAdd,addDids,editDid,removeDids,expandRange,parseDidList} from '../public/live-dids-model.js';
const row={Id:4,ExternalNumber:'0800000000',DidNumbers:['0800000000','+61800000001','*1234'],RoutingRules:[{Id:7,Condition:'BasedOnDID',Data:'+61800000001',OfficeHoursDestination:{To:'IVR',Name:'Sales',Number:'800'}},{Id:8,Condition:'BasedOnCallerID',Data:'*1234',OfficeHoursDestination:{To:'Queue',Name:'Other'}}]};
test('exact rule association, main DID protection and imported wildcard preserved',()=>{
 const d=importedDids(row);assert.equal(d.length,3);assert(d[0].main);assert.equal(d[2].number,'*1234');assert.equal(routeDescription(d[1],'Main'),'Digital Receptionist · Sales');assert.match(routeDescription(d[2],'Main'),/No exact rule/);
 assert.throws(()=>removeDids(d,new Set([d[0].number]),row.ExternalNumber));
});
test('missing route inventory distinguished from no exact match',()=>assert.equal(routeDescription(importedDids({...row,RoutingRules:null})[0],''),'Routing unavailable'));
test('cross-trunk and draft reservations include main and all gateway types',()=>{
 const set=reservations([row,{Id:5,ExternalNumber:'0811111111',DidNumbers:['0811111112']}],new Map([['new:1',{main:'0822222222',dids:[{number:'0822222223'}]}]]),4);
 assert(set.has('0811111112'));assert(set.has('0822222223'));assert(set.has('0822222222'));assert(!set.has(row.ExternalNumber));
});
test('atomic batch validation rejects duplicate, invalid and reserved entries',()=>{
 const d=importedDids(row),copy=structuredClone(d),reserved=new Set(['0811111111']);
 assert.throws(()=>addDids(d,['0800000002','0800000002'],reserved));
 assert.throws(()=>addDids(d,['0800000002','0811111111'],reserved));
 assert.throws(()=>addDids(d,['0800000002','hello'],reserved));
 assert.deepEqual(d,copy);
});
test('new numbers preserve leading zeroes and + exactly',()=>{
 const d=addDids([],['001234','+61812345678'],new Set());assert.deepEqual(d.map(x=>x.number),['001234','+61812345678']);assert.equal(routeDescription(d[0],''),'Default route (draft)');
});
test('renaming imported DID preserves original rule metadata but requires review',()=>{
 const d=importedDids(row),next=editDid(d,'+61800000001','+61800000002',new Set(),row.ExternalNumber);
 assert.equal(next[1].originalNumber,'+61800000001');assert.equal(next[1].rules[0].Id,7);assert.match(routeDescription(next[1],''),/review required/);assert.equal(d[1].number,'+61800000001');
 assert.throws(()=>editDid(d,row.ExternalNumber,'1234',new Set(),row.ExternalNumber));
});
test('bulk removal leaves other rows unchanged',()=>{
 const d=importedDids(row);assert.deepEqual(removeDids(d,new Set(['+61800000001','*1234']),row.ExternalNumber).map(x=>x.number),[row.ExternalNumber]);assert.equal(d.length,3);
});
test('range retains leading zeroes, validates order and cap',()=>{
 assert.deepEqual(expandRange('0008','0010'),['0008','0009','0010']);assert.deepEqual(expandRange('+618001','+618003'),['+618001','+618002','+618003']);
 for(const [a,b] of [['01','100'],['010','001'],['0000','1000'],['+001','003']])assert.throws(()=>expandRange(a,b));
});
test('paste and CSV import preserve number format, select DID column',()=>{
 assert.deepEqual(parseDidList('0012\n+61812345678;0013'),['0012','+61812345678','0013']);
 assert.deepEqual(parseDidList('Name,DID\r\n"Sales, team","0012"\r\nSupport,+61812345678'),['0012','+61812345678']);
 assert.deepEqual(parseDidList('DID\n0001'),['0001']);assert.throws(()=>parseDidList('"0012'));
 assert.deepEqual(parseDidList('08 1234 5678'),['08 1234 5678']);assert(!validDid('08 1234 5678'));
});
test('batch and draft limits enforced',()=>{
 assert(validateAdd(['0001'],[],new Set(),0).length);
 assert.throws(()=>parseDidList(Array.from({length:1001},(_,i)=>String(i+1000)).join('\n')));
});

test('DID table labels known department RoutePoint as Department without changing raw rule',()=>{
 const dest={To:'RoutePoint',Type:'Group',Number:'GRP0004',Name:'Lab Preview85'};
 const d={number:'01234567890',originalNumber:'01234567890',rules:[{OfficeHoursDestination:dest}]};
 assert.equal(routeDescription(d,'',[{Id:4,Number:'GRP0004',Name:'Lab Preview85'}]),'Department · Lab Preview85 (GRP0004)');
 assert.equal(routeDescription(d,'',[]),'RoutePoint · Lab Preview85');
 assert.equal(dest.To,'RoutePoint');
});
