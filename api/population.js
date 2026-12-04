// Verified public statistical snapshot. No upstream calls or secret values in the response.
const snapshot=require('../data/busan-population.json');
module.exports=async(req,res)=>{if(req.method!=='GET')return res.status(405).json({error:'GET only'});res.setHeader('Cache-Control','public, s-maxage=86400');return res.status(200).json(snapshot)};
