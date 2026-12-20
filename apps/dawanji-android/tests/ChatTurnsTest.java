package com.dsh.pet.dawanji;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class ChatTurnsTest {
    public static void main(String[] args) throws Exception {
        ExecutorService workers=Executors.newFixedThreadPool(2);
        try {
            Random together=new Random() {
                int draws;
                public int nextInt(int n) {return ++draws<=4?n-1:0;}
            };
            List<String> roles=Arrays.asList("a","b","c","d","e");
            List<String> sent=new ArrayList<>();
            List<Integer> snapshots=new ArrayList<>();
            CountDownLatch firstDelivery=new CountDownLatch(1);
            ChatTurns.<String,String>run(roles,together,workers,()->false,()->{
                int size=sent.size();
                snapshots.add(size);
                return speaker->{
                    if(size==0 && speaker.equals("a") && !firstDelivery.await(4,TimeUnit.SECONDS))
                        throw new AssertionError("Other speaker blocked");
                    return speaker;
                };
            },speaker->{sent.add(speaker);firstDelivery.countDown();});
            assert snapshots.equals(Arrays.asList(0,2,4)):snapshots;
            assert sent.get(0).equals("b") && sent.get(1).equals("a"):sent;
            assert sent.size()==roles.size() && sent.containsAll(roles);
            Set<String> openers=new HashSet<>();
            Random random=new Random(19);
            for(int round=0;round<20;round++) {
                sent.clear();
                ChatTurns.<String,String>run(roles,random,workers,()->false,()->speaker->speaker,sent::add);
                assert sent.size()==roles.size() && sent.containsAll(roles);
                openers.add(sent.get(0));
            }
            assert openers.size()>1;
            assert roles.get(0).equals("a");
            AtomicBoolean closed=new AtomicBoolean();
            sent.clear();
            ChatTurns.<String,String>run(roles,together,workers,closed::get,()->speaker->speaker,
                speaker->{sent.add(speaker);closed.set(true);});
            assert sent.size()==1;
            System.out.println("OK Android group order, overlapping replies, history snapshots, dismissal");
        } finally {workers.shutdownNow();}
    }
}
