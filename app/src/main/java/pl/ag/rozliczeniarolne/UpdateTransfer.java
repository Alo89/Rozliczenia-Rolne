package pl.ag.rozliczeniarolne;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.function.IntConsumer;

final class UpdateTransfer {
    private UpdateTransfer() {}

    static void copy(InputStream input, OutputStream output, long size, IntConsumer progress) throws IOException {
        if (size <= 0) throw new IllegalArgumentException("Rozmiar musi być większy od zera");
        byte[] buffer = new byte[16384];
        long received = 0;
        int previous = 0;
        while (received < size) {
            int length = (int) Math.min(buffer.length, size - received);
            int read = input.read(buffer, 0, length);
            if (read < 0) throw new EOFException("Pobrano tylko część pliku aktualizacji.");
            output.write(buffer, 0, read);
            received += read;
            int percent = (int) (received * 100 / size);
            if (percent > previous) {
                progress.accept(percent);
                previous = percent;
            }
        }
    }
}
