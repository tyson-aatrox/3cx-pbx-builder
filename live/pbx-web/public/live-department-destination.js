// Native 3CX departments can be represented as To: RoutePoint, Type: Group.
// Resolve by unique department DN, never by display name or membership.
export function resolveDepartmentDestination(value,departments=[]){
 if(!value||typeof value.Number!=='string'||!/^GRP[0-9]+$/.test(value.Number))return null;
 const to=typeof value.To==='number'?({2:'Extension',12:'RoutePoint'}[value.To]):value.To;
 const peer=typeof value.Type==='number'?({0:'None',1:'Extension',10:'Group',11:'RoutePoint'}[value.Type]):value.Type;
 if(!['RoutePoint','Extension','Group'].includes(to))return null;
 if(value.Type!=null&&!['','None','Extension','Group','RoutePoint'].includes(peer))return null;
 const matches=departments.filter(d=>d.Number===value.Number);
 return matches.length===1?matches[0]:null;
}
