import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.ProtectionDomain;
import jdk.internal.org.objectweb.asm.ClassReader;
import jdk.internal.org.objectweb.asm.ClassVisitor;
import jdk.internal.org.objectweb.asm.ClassWriter;
import jdk.internal.org.objectweb.asm.MethodVisitor;
import jdk.internal.org.objectweb.asm.Opcodes;

/** Lets a test node live in the future: every clock the node reads runs ahead by the seconds written in /tmp/clock. */
public class Clock {
    public static long now() {
        try {
            return System.currentTimeMillis() + 1000 * Long.parseLong(Files.readString(Path.of("/tmp/clock")).trim());
        } catch (Exception nothingWrittenYet) {
            return System.currentTimeMillis();
        }
    }

    public static void premain(String unused, Instrumentation node) {
        node.addTransformer(new ClassFileTransformer() {
            @Override
            public byte[] transform(ClassLoader loader, String name, Class<?> type, ProtectionDomain domain, byte[] code) {
                if (name == null || !(name.startsWith("org/tron/") || name.startsWith("org/joda/"))) return null;
                ClassReader reader = new ClassReader(code);
                ClassWriter writer = new ClassWriter(reader, 0);
                reader.accept(new ClassVisitor(Opcodes.ASM8, writer) {
                    @Override
                    public MethodVisitor visitMethod(int access, String method, String shape, String signature, String[] thrown) {
                        return new MethodVisitor(Opcodes.ASM8, super.visitMethod(access, method, shape, signature, thrown)) {
                            @Override
                            public void visitMethodInsn(int opcode, String owner, String called, String type, boolean onInterface) {
                                boolean clock = owner.equals("java/lang/System") && called.equals("currentTimeMillis");
                                super.visitMethodInsn(opcode, clock ? "Clock" : owner, clock ? "now" : called, type, onInterface);
                            }
                        };
                    }
                }, 0);
                return writer.toByteArray();
            }
        });
    }
}
