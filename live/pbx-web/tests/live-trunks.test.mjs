import test from 'node:test';
import assert from 'node:assert/strict';
import {standardTrunks,supportedTemplates,baseDraft,applyTemplate,validateDraft,defaultRules} from '../public/live-trunks-model.js';
const template={Id:'provider-A',Name:'Test',AddAllowed:true,Editors:['Voip'],Countries:['AU'],DefaultRegistrarPort:5060,DefaultProxyPort:0};
const valid=()=>({...applyTemplate(baseDraft(),template),name:'Lab test',main:'0861001000',host:'sip.example.net',registration:'InOutCalls',calls:'4',authId:'lab-test'});
test('provider trunks exclude bridges and unknown gateways',()=>assert.deepEqual(standardTrunks([{Id:1,Gateway:{Type:'Provider'}},{Id:2,Gateway:{Type:'BridgeMaster'}},{Id:3,Gateway:{}},{Id:4,Gateway:{Type:2}}]).map(x=>x.Id),[1,4]));
test('catalogue accepts addable VoIP templates only',()=>assert.deepEqual(supportedTemplates([template,{...template,AddAllowed:false},{...template,Editors:['Messaging']}]),[template]));
test('template ports only; credentials never populated',()=>{const d=applyTemplate(baseDraft(),template);assert.equal(d.port,5060);assert.equal(d.proxyPort,0);assert.equal(d.authId,'');assert.equal(d.host,'');assert(!Object.hasOwn(d,'password'));});
test('main number retained and valid draft accepted',()=>{const d=valid();assert.deepEqual(validateDraft(d,{templates:[template]}),[]);assert.equal(d.main,'0861001000');});
test('registration requires ID for new trunk',()=>{assert(validateDraft({...valid(),authId:''},{templates:[template]}).some(x=>x.includes('authentication ID')));assert.deepEqual(validateDraft({...valid(),authId:'',registration:'Nothing'},{templates:[template]}),[]);});
test('reject invalid host ports and duplicate imported main number',()=>{const errors=validateDraft({...valid(),host:'https://sip.example.net',port:65536},{templates:[template],trunks:[{Id:1,ExternalNumber:'0861001000'}]});assert.equal(errors.length,3);});
test('imported existing credentials untouched, default rule enum verified',()=>{const row={Id:4,ExternalNumber:'0861001000',AuthPassword:{Value:'secret'},AuthID:'secret',Gateway:{Name:'Example',Host:'sip.example.net',TemplateFilename:'provider-A',RequireRegistrationFor:3,Port:5060},SimultaneousCalls:4,RoutingRules:[{Condition:4,OfficeHoursDestination:{To:'IVR',Number:'800'}}]};const d=baseDraft(row);assert.equal(defaultRules(row).length,1);assert.equal(d.authId,'');assert(!JSON.stringify(d).includes('secret'));assert.equal(d.registration,'InOutCalls');assert.deepEqual(validateDraft(d,{id:4,trunks:[row]}),[]);});
import {routeTypes,routeParts,routeChoices,routeKey,scopeSelection,applyNativeDefaults} from '../public/live-trunks-model.js';
test('native defaults preserve auto-discovery zero and exclude credentials',()=>{
 const d=applyNativeDefaults(valid(),template,{Gateway:{Name:'Provider',Host:'sip.example.net',Port:0,ProxyHost:'proxy.example.net',ProxyPort:0,RequireRegistrationFor:'Nothing'},SimultaneousCalls:10,TransportRestriction:'TLS',AuthPassword:{Value:'secret'}});
 assert.equal(d.port,0);assert.equal(d.proxyPort,0);assert.equal(d.host,'sip.example.net');assert.equal(d.registration,'Nothing');assert.equal(d.transport,'TLS');assert(!JSON.stringify(d).includes('secret'));
});
test('system wide scope mutually exclusive with individual departments',()=>{
 assert.deepEqual(scopeSelection(['system','2'],['system']),['2']);assert.deepEqual(scopeSelection(['system','2'],['2']),['system']);assert.deepEqual(scopeSelection([],['2']),['system']);
});
test('typed route options and voicemail enabled users only',()=>{
 const peers=[{Type:'Queue',Number:'801',Name:'Sales'},{Type:1,Number:'100',Name:'User'},{Type:'IVR',Number:'802',Name:'IVR'}];
 assert.equal(Object.keys(routeTypes).length,7);assert.deepEqual(routeChoices('Queue',peers,[]).map(x=>x.number),['801']);
 assert.deepEqual(routeChoices('VoiceMail',peers,[{Number:'100',VMEnabled:true},{Number:'101',VMEnabled:false}]).map(x=>x.number),['100']);
 assert.equal(routeParts(routeKey('External','','+61861001000')).external,'+61861001000');
 assert.equal(routeParts('[4,"800",null]').type,'RingGroup');
});
import {outsideDigits,validOutsideNumber} from '../public/live-trunks-model.js';
test('outside number digits only; leading zeroes retained',()=>{
 assert.equal(outsideDigits('08 ab-6100+1000'),'0861001000');
 assert(validOutsideNumber('0861001000'));
 for(const value of ['+61861001000','08 61001000','1e6','123.5','-123','abc',''])assert(!validOutsideNumber(value));
 assert.equal(outsideDigits('0'.repeat(40)).length,32);
});
