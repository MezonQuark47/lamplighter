# TRON's own node with a network of its own, for tools/e2e.ts. The one addition is a clock that can be moved, because
# taking TRX out of a stake takes a day even on a test network.
FROM eclipse-temurin:17-jdk AS clock
WORKDIR /clock
COPY Clock.java .
RUN javac --add-exports java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED Clock.java \
 && printf 'Premain-Class: Clock\n' > manifest \
 && jar cfm clock.jar manifest *.class

FROM tronbox/tre@sha256:f4332e11df12a9f360639a4546fd046593909630fda48af00b30410c144342f0
COPY --from=clock /clock/clock.jar /clock.jar
ENV JAVA_TOOL_OPTIONS="-javaagent:/clock.jar --add-exports=java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED"
ENV accounts=4 defaultBalance=750000000
EXPOSE 9090
