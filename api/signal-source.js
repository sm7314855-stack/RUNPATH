// Verified public-data snapshot; no external request during route searches.
const snapshot=require('../data/traffic-signals.json');
module.exports=async(req,res)=>{if(req.method!=='GET')return res.status(405).json({error:'GET only'});res.setHeader('Cache-Control','public, s-maxage=86400');return res.status(200).json(snapshot)};
