import { deviceFields } from './core.mjs';
import { blocksOf } from './rich-text.mjs';
import { sceneOf } from './scene.mjs';

function text(value) {
  return blocksOf(value || '').map(block=>block.runs.map(run=>run.text).join('')).join('\n');
}

async function spreadsheet(records) {
  const {default:write} = await import('write-excel-file/browser');
  const headers = ['Diagram','Component','Type',...Object.values(deviceFields),'Status source','IP conflict','Subtitle','Description'];
  const data = records.map(record=>record.map(value=>({type:String,value:String(value || '')})));
  return write([headers.map(value=>({value,fontWeight:'bold',backgroundColor:'#922E35',color:'#FFFFFF'})), ...data],
    { sheet:'Inventory',stickyRowsCount:1,columns:headers.map(name=>({width:name==='Description'?58:25})) }).toBlob();
}

async function renderDiagram(svg) {
  const url = URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const ratio = Math.min(3,2300/image.width,1500/image.height);
    canvas.width = Math.max(1,Math.round(image.width*ratio));
    canvas.height = Math.max(1,Math.round(image.height*ratio));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

export async function report(format,model,rows,svg) {
  const name = id => model.nodes.find(n=>n.id===id)?.label || model.name;
  const records = rows.map(n=>[name(n.parentId),n.label,model.icons.find(i=>i.id===n.type)?.label || n.type,
    ...Object.keys(deviceFields).map(key=>n[key]),n.monitored?'Prometheus':'Manual',n.conflict?'Yes':'No',text(n.subtitle),text(n.description)]);
  if (format==='xlsx') return spreadsheet(records);

  const {jsPDF} = await import('jspdf');
  const pdf = new jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
  const font = new Uint8Array(await (await fetch('/assets/fonts/Poppins-Regular.ttf')).arrayBuffer());
  let data = '';
  for (let i=0; i<font.length; i+=4096) data+=String.fromCharCode(...font.subarray(i,i+4096));
  pdf.addFileToVFS('Poppins.ttf',btoa(data));
  pdf.addFont('Poppins.ttf','Poppins','normal');
  pdf.setFont('Poppins');
  const date = new Date().toLocaleDateString();
  let page = 0, y;
  function header(title) {
    if (page++) pdf.addPage();
    pdf.setTextColor('#9d3039').setFontSize(10).text('DiagClaw   /   '+date,15,12);
    pdf.text(String(page),282,12,{align:'right'});
    pdf.setTextColor('#252226').setFontSize(16).text(title,15,23,{maxWidth:265});
    y = 35;
  }
  const parents = new Set(['',...[...model.nodes,...model.notes,...model.groups,...model.edges].map(item=>item.parentId||'')]);
  for (const id of parents) {
    header(id ? 'Inside '+name(id) : model.name);
    const canvas = await renderDiagram(await svg(sceneOf(model,id)));
    const scale = Math.min(267/canvas.width,155/canvas.height);
    const w = canvas.width*scale, h = canvas.height*scale;
    pdf.addImage(canvas,'PNG',(297-w)/2,35+(155-h)/2,w,h);
  }
  const details = ['Diagram','Component','Type',...Object.values(deviceFields),'Status source','IP conflict','Subtitle','Description'];
  header('Device inventory  /  '+rows.length);
  function line(label,value) {
    pdf.setFontSize(10);
    for (const part of pdf.splitTextToSize(String(value),208)) {
      if (y>195) { header('Device inventory · continued'); pdf.setFontSize(10); }
      pdf.setTextColor('#756568').text(label,15,y);
      pdf.setTextColor('#232126').text(part,70,y);
      label='';
      y+=5;
    }
  }
  if (model.description) line('About',text(model.description));
  records.forEach((record,i)=>{
    if (y>147) header('Device inventory');
    y+=5;
    pdf.setTextColor('#9d3039').setFontSize(12).text((i+1)+'. '+record[1],15,y,{maxWidth:260});
    y+=9;
    record.forEach((value,k)=>{if(k!==1 && value) line(details[k],value);});
    y+=4;
  });
  return pdf.output('blob');
}
