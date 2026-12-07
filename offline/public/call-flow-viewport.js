export const callFlowCanvasWidth=2000;
export const callFlowCanvasHeight=1600;
export const minimumCallFlowNodeWidth=232;
export const maximumCallFlowNodeWidth=1200;
export const minimumCallFlowZoom=0.55;
export const maximumCallFlowZoom=1.5;

export function callFlowNodeWidth(outputCount=1) {
  const count=Math.max(Number(outputCount)||0,1);
  return Math.min(maximumCallFlowNodeWidth,Math.max(minimumCallFlowNodeWidth,96+count*92));
}

export function callFlowNodeHeight(outputCount) {
  return 66+Math.max(Number(outputCount)||0,1)*24;
}

export function callFlowOutputPortPosition(nodeX,nodeY,outputIndex,outputCount,nodeWidth=callFlowNodeWidth(outputCount),nodeHeight=callFlowNodeHeight(outputCount)) {
  const count=Math.max(Number(outputCount)||0,1);
  const width=Math.max(minimumCallFlowNodeWidth,Number(nodeWidth)||minimumCallFlowNodeWidth);
  const height=Math.max(1,Number(nodeHeight)||callFlowNodeHeight(count));
  return {
    x:Number(nodeX)+((Number(outputIndex)+1)*width)/(count+1),
    y:Number(nodeY)+height
  };
}

export function clampCallFlowZoom(value) {
  const number=Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.max(minimumCallFlowZoom,Math.min(maximumCallFlowZoom,number));
}

export function viewportToCanvasPoint(clientX,clientY,canvasRect,zoom) {
  const scale=clampCallFlowZoom(zoom);
  return {x:(clientX-canvasRect.left)/scale,y:(clientY-canvasRect.top)/scale};
}

export function calculateFitZoom(bounds,viewportWidth,viewportHeight,padding=64) {
  if (!bounds||viewportWidth<=0||viewportHeight<=0) return 1;
  const width=Math.max(1,bounds.maxX-bounds.minX);
  const height=Math.max(1,bounds.maxY-bounds.minY);
  return clampCallFlowZoom(Math.min((viewportWidth-padding*2)/width,(viewportHeight-padding*2)/height,1.25));
}

export function calculateCenteredScroll(bounds,zoom,viewportWidth,viewportHeight) {
  if (!bounds) return {left:0,top:0};
  const scale=clampCallFlowZoom(zoom);
  return {
    left:Math.max(0,((bounds.minX+bounds.maxX)/2)*scale-viewportWidth/2),
    top:Math.max(0,((bounds.minY+bounds.maxY)/2)*scale-viewportHeight/2)
  };
}

export function calculatePanScroll(startLeft,startTop,startX,startY,currentX,currentY) {
  return {
    left:Math.max(0,Number(startLeft)-(Number(currentX)-Number(startX))),
    top:Math.max(0,Number(startTop)-(Number(currentY)-Number(startY)))
  };
}
