package app.capyswitch.pocket;

import java.nio.file.*;
import java.util.*;
import org.json.*;

class PlaybackTest {
    static void verify(boolean value) { if(!value) throw new AssertionError(); }
    public static void main(String[] args) throws Exception {
        byte[] file=Files.readAllBytes(Path.of(args[0]));
        int block=VideoBlocks.BLOCK;
        verify(file.length>block*5);
        List<Long> fetches=new ArrayList<>();
        VideoBlocks data=new VideoBlocks(file.length,start->{
            verify(start%block==0);
            fetches.add(start);
            return Arrays.copyOfRange(file,start.intValue(),Math.min(file.length,start.intValue()+block));
        });
        byte[] buf=new byte[32776];
        for(int pos:new int[]{0,1024,file.length-100,block-10,block,block+2}){
            int n=data.read(pos,buf,8,32768);
            verify(n>0 && Arrays.equals(buf,8,8+n,file,pos,pos+n));
        }
        verify(fetches.size()==3);
        for(int p=0;p<file.length;){
            int n=data.read(p,buf,0,32768);
            verify(n>0 && Arrays.equals(buf,0,n,file,p,p+n));
            p+=n;
        }
        int prior=fetches.size();
        verify(data.read(0,buf,0,1)==1 && fetches.size()==prior+1);
        verify(data.read(file.length,buf,0,1)==-1);
        data.close();
        try {data.read(0,buf,0,1); throw new AssertionError();} catch(Exception expected){}
        System.out.println("MP4 byte checks passed, "+file.length+" bytes, random seeks, bounded cache, EOF and close");
        JSONArray releases=new JSONArray(Files.readString(Path.of(args[1])));
        Release current=Objects.requireNonNull(UpdatesKt.newest(releases));
        System.out.println("Public Android feed: "+current.getName());
        verify(UpdatesKt.number("0.10.0")>UpdatesKt.number("0.9.9"));
        String tag="android-v0.10.0", fileName="CapySwitch-Android-0.10.0.apk";
        JSONObject a=new JSONObject().put("name",fileName).put("size",100).put("state","uploaded")
            .put("browser_download_url","https://github.com/xioahuihui-1024/CodexAuth/releases/download/"+tag+"/"+fileName)
            .put("digest","sha256:"+"a".repeat(64));
        JSONObject r=new JSONObject().put("tag_name",tag).put("draft",false).put("prerelease",false)
            .put("assets",new JSONArray().put(a));
        releases.put(r);
        verify(UpdatesKt.newest(releases).getName().equals("0.10.0"));
        r.put("prerelease",true);verify(UpdatesKt.newest(releases).equals(current));
        r.put("prerelease",false);a.put("browser_download_url","https://example.org/"+fileName);
        verify(UpdatesKt.newest(releases).equals(current));
        System.out.println("Release selection passed");
    }
}
