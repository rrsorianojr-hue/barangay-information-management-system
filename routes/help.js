const router = require('express').Router();
const guide = require('../lib/guide.json');
const needLogin = (req,res,next) => req.user ? next() : res.redirect('/login?next='+encodeURIComponent(req.originalUrl));
function edition(req,res) {
  const staff = req.user.role !== 'resident';
  const site = new URL(req.protocol+'://'+req.get('host')).origin;
  const barangay = 'Barangay '+(res.locals.settings.barangay || 'Office');
  const blocks = JSON.parse(JSON.stringify(guide.blocks.filter(b=>staff || b.aud==='all')),(_,v)=>
    typeof v==='string' ? v.replaceAll('{{origin}}',()=>site).replaceAll('{{barangay}}',()=>barangay) : v);
  return {title:'Help & user guide',staff,blocks,site,barangay,DEV:guide.DEV};
}
router.get('/help',needLogin,(req,res)=>res.render('help',edition(req,res)));
router.get('/help/guide.pdf',needLogin,(req,res)=>res.redirect('/help?print=1'));
router.get('/help/guide.docx',needLogin,async(req,res)=>{
  const data=edition(req,res);
  const doc=await require('../lib/guide-word')(data);
  res.set('Cache-Control','private, no-store').attachment('BIMS-Guide.docx').send(doc);
});
module.exports=router;
