// Loads the browser file app/mapper.js in a bare context (works regardless of package "type").
const vm=require('vm'), fs=require('fs'), path=require('path');
const ctx={}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','app','mapper.js'),'utf8'),ctx);
module.exports=ctx.Mapper;
