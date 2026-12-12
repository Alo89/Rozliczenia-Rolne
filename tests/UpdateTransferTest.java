package pl.ag.rozliczeniarolne;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public final class UpdateTransferTest {
    public static void main(String[] args) throws Exception {
        byte[] expected = new byte[500];
        Arrays.fill(expected, (byte) 42);
        InputStream withoutEnd = new InputStream() {
            int offset;

            @Override public int read(byte[] buffer, int start, int count) {
                if (offset >= expected.length) throw new AssertionError("Tried to read past the advertised file size");
                buffer[start] = expected[offset++];
                return 1;
            }

            @Override public int read() {
                throw new AssertionError("Expected a buffered read");
            }
        };
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        List<Integer> percentages = new ArrayList<>();
        UpdateTransfer.copy(withoutEnd, output, expected.length, percentages::add);
        if (!Arrays.equals(expected, output.toByteArray())) throw new AssertionError("Incorrect file bytes");
        if (percentages.size() != 100) throw new AssertionError("Progress repeated existing values");
        for (int i = 0; i < percentages.size(); i++) {
            if (percentages.get(i) != i + 1) throw new AssertionError("Incorrect progress");
        }

        try {
            UpdateTransfer.copy(new ByteArrayInputStream(expected), new ByteArrayOutputStream(),
                    expected.length + 1, ignored -> {});
            throw new AssertionError("Accepted a truncated file");
        } catch (EOFException expectedFailure) {
            System.out.println("Update transfer tests passed");
        }
    }
}
