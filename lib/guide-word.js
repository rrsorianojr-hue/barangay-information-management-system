// Use the same role-filtered guide content as the browser.
const Zip = require('jszip');
module.exports = async function word({barangay,site,blocks,DEV}) {
  const zip=new Zip();
  const text=s=>String(s || '').replaceAll('**','').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  let body='';
  function line(value,size=22) {
    body+='<w:p><w:pPr><w:spacing w:after="120"/>'+(size>22?'<w:keepNext/>':'')+'</w:pPr><w:r><w:rPr>'+
      (size>22?'<w:b/><w:color w:val="15456B"/>':'')+'<w:sz w:val="'+size+'"/></w:rPr><w:t>'+text(value)+'</w:t></w:r></w:p>';
  }
  line('B.I.M.S. guide · '+barangay,36);
  line(site);
  for(const b of blocks) {
    if(b.t==='developer'){
      line('About the developer',30);line(DEV.name);line(DEV.title);DEV.bio.forEach(t=>line(t));
    } else if(b.text) line(b.text,({h1:32,h2:27,h3:24})[b.t] || 22);
    else if(b.items) b.items.forEach((t,i)=>line((b.t==='num'?(i+1)+'. ':'• ')+t));
    else if(b.rows) [b.head,...b.rows].filter(row=>row.some(Boolean)).forEach(row=>line(row.join('   ·   ')));
  }
  zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>');
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
};
