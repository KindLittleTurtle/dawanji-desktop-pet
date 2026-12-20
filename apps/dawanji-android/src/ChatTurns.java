package com.dsh.pet.dawanji;

import java.util.*;
import java.util.concurrent.*;
import java.util.function.*;

final class ChatTurns {
    interface Reply<T,R> { R get(T speaker) throws Exception; }
    interface Start<T,R> { Reply<T,R> snapshot() throws Exception; }

    // The caller owns history. Workers only receive the snapshot for their batch.
    static <T,R> void run(List<T> roles, Random random, Executor executor, BooleanSupplier closed,
                          Start<T,R> start, Consumer<R> deliver) throws Exception {
        List<T> order=new ArrayList<>(roles);
        Collections.shuffle(order,random);
        for(int i=0;i<order.size() && !closed.getAsBoolean();) {
            int count=i+1<order.size() && random.nextInt(3)==0?2:1;
            Reply<T,R> reply=start.snapshot();
            CompletionService<R> results=new ExecutorCompletionService<>(executor);
            for(int n=0;n<count;n++) {
                T role=order.get(i++);
                results.submit(()->closed.getAsBoolean()?null:reply.get(role));
            }
            ExecutionException failure=null;
            for(int n=0;n<count;n++) {
                try {
                    R result=results.take().get();
                    if(closed.getAsBoolean()) return;
                    deliver.accept(result);
                } catch(ExecutionException e) { failure=e; }
            }
            if(failure!=null) throw failure;
        }
    }
}
