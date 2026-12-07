export const workflowPages = ["pbx","departments","users","handsets","trunks","call-flows","outbound","review"];

export function normaliseWorkflowPage(value) {
  const page=String(value||"").replace(/^#/,"");
  return workflowPages.includes(page)?page:workflowPages[0];
}

export function initWorkflow({onPageChange}={}) {
  const pages=[...document.querySelectorAll("[data-workflow-page]")];
  const links=[...document.querySelectorAll("[data-workflow-link]")];
  const previous=document.querySelector("#previousPage");
  const next=document.querySelector("#nextPage");
  const progress=document.querySelector("#workflowProgress");

  const show=value=>{
    const page=normaliseWorkflowPage(value),index=workflowPages.indexOf(page);
    pages.forEach(element=>{element.hidden=element.dataset.workflowPage!==page;element.classList.toggle("active",element.dataset.workflowPage===page)});
    links.forEach((element,linkIndex)=>{element.classList.toggle("active",element.dataset.workflowLink===page);element.classList.toggle("complete",linkIndex<index);if(element.dataset.workflowLink===page)element.setAttribute("aria-current","step");else element.removeAttribute("aria-current")});
    previous.disabled=index===0;
    next.disabled=index===workflowPages.length-1;
    next.textContent=index===workflowPages.length-2?"Review":"Next";
    progress.textContent=`Step ${index+1} of ${workflowPages.length}`;
    onPageChange?.(page,index);
    return page;
  };
  const navigate=offset=>{const current=workflowPages.indexOf(normaliseWorkflowPage(location.hash)),target=workflowPages[Math.max(0,Math.min(workflowPages.length-1,current+offset))];location.hash=target;show(target);window.scrollTo({top:0,behavior:"smooth"})};
  previous.addEventListener("click",()=>navigate(-1));
  next.addEventListener("click",()=>navigate(1));
  window.addEventListener("hashchange",()=>show(location.hash));
  if(!location.hash)history.replaceState(null,"",`#${workflowPages[0]}`);
  show(location.hash);
  return {show,current:()=>normaliseWorkflowPage(location.hash)};
}
