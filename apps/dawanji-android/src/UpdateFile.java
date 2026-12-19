package com.dsh.pet.dawanji;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

// Only the system installer receives a temporary read grant for this one verified file.
public final class UpdateFile extends ContentProvider {
    static final Uri URI=Uri.parse("content://com.dsh.pet.dawanji.update/update.apk");
    static final String TYPE="application/vnd.android.package-archive";
    static File apk(Context context) { return new File(context.getCacheDir(),"verified-update.apk"); }
    public boolean onCreate() { return true; }
    public String getType(Uri u) { return URI.equals(u)?TYPE:null; }
    public ParcelFileDescriptor openFile(Uri u,String mode) throws FileNotFoundException {
        if(!URI.equals(u) || !"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(apk(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    public Cursor query(Uri u,String[] projection,String where,String[] args,String sort) {
        if(!URI.equals(u)) return null;
        String[] columns=projection!=null?projection:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor cursor=new MatrixCursor(columns);
        MatrixCursor.RowBuilder row=cursor.newRow();
        for(String column:columns) {
            if(OpenableColumns.DISPLAY_NAME.equals(column)) row.add("update.apk");
            else if(OpenableColumns.SIZE.equals(column)) row.add(apk(getContext()).length());
            else row.add(null);
        }
        return cursor;
    }
    public Uri insert(Uri u,ContentValues v) { throw new UnsupportedOperationException(); }
    public int delete(Uri u,String s,String[] a) { throw new UnsupportedOperationException(); }
    public int update(Uri u,ContentValues v,String s,String[] a) { throw new UnsupportedOperationException(); }
}
